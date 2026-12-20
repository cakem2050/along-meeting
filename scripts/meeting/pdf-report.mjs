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
  recordTranscriptPdfState,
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

const FONTS_DIR = process.env.ALONG_MEETING_FONTS_DIR
  ? path.resolve(process.env.ALONG_MEETING_FONTS_DIR)
  : path.join(REPO_ROOT, 'assets', 'fonts');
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
      const prevEndsNoBreak = /[\s:(\[{"'‘“]$/.test(prev);
      const currStartsNoBreak = /^[\s\.,;:!?\-\u2013\u2014\/)\]}"'’”\u0E46]/.test(segment);
      const involvesThai = THAI_REGEX.test(prev) || THAI_REGEX.test(segment);
      if (involvesThai && !prevEndsNoBreak && !currStartsNoBreak) {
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
 * Supports: `code`, [label](https://...), **bold**, __bold__, *italic*, and [MM:SS] timestamp pills,
 * including nested inline code/timestamps inside bold or italic runs.
 */
export function parseInlineMarkdownRuns(raw, baseStyle = {}, depth = 0) {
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
      // Inline code — use NBSP padding so pdfmake never splits an orphaned grey background sliver across lines
      const code = match[1];
      const ascii = isAsciiOnly(code);
      const inner = ascii
        ? code.length <= 36
          ? code.replace(/ /g, '\u00A0')
          : code
        : segmentThaiText(code, { preserveShort: true });
      runs.push({
        ...baseStyle,
        text: `\u00A0${inner}\u00A0`,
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
      // Bold (recursively parse nested inline code / timestamps / links)
      const boldText = match[4] ?? match[5];
      const boldStyle = {
        ...baseStyle,
        bold: true,
        color: baseStyle.color || COLOR_SLATE_900,
      };
      if (depth < 3 && /[`[\]]/.test(boldText)) {
        runs.push(...parseInlineMarkdownRuns(boldText, boldStyle, depth + 1));
      } else {
        runs.push({
          ...boldStyle,
          text: segmentThaiText(boldText),
        });
      }
    } else if (match[6] !== undefined) {
      // Italic (IBM Plex Sans Thai has no dedicated italic cut; render with subtle emphasis color)
      const italicText = match[6];
      const italicStyle = {
        ...baseStyle,
        italics: true,
        color: COLOR_SLATE_700,
      };
      if (depth < 3 && /[`[\]]/.test(italicText)) {
        runs.push(...parseInlineMarkdownRuns(italicText, italicStyle, depth + 1));
      } else {
        runs.push({
          ...italicStyle,
          text: segmentThaiText(italicText),
        });
      }
    } else if (match[7] !== undefined) {
      // Timestamp pill [04:12] — keep unbroken with NBSP padding
      const ts = match[7].replace(/\s*[–-]\s*/g, '-');
      runs.push({
        ...baseStyle,
        text: `\u00A0${ts}\u00A0`,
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

function stripInlineMarkdownPlain(raw) {
  return sanitizePdfText(raw)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim();
}

function computeGfmTableWidths(headers, rows) {
  const colCount = Math.max(1, headers.length);
  if (colCount === 1) return ['*'];

  const stats = headers.map((h, colIdx) => {
    const headerPlain = stripInlineMarkdownPlain(h);
    const cellLens = rows
      .map((r) => stripInlineMarkdownPlain(r[colIdx] || '').length)
      .sort((a, b) => a - b);
    const maxCell = cellLens.length > 0 ? cellLens[cellLens.length - 1] : 0;
    const p75Cell =
      cellLens.length > 0 ? cellLens[Math.min(cellLens.length - 1, Math.floor(cellLens.length * 0.75))] : 0;
    return { colIdx, headerPlain, headerLen: headerPlain.length, maxCell, p75Cell };
  });

  const maxP75 = Math.max(1, ...stats.map((s) => s.p75Cell));
  const widths = stats.map((s) => {
    const isIndexHeader = /^(#|no\.?|ลำดับ|ข้อ)$/i.test(s.headerPlain);
    if ((isIndexHeader && s.maxCell <= 4) || (s.headerLen <= 2 && s.maxCell <= 3)) {
      return 26;
    }

    const isShortMetaHeader =
      /(?:priority|ความสำคัญ|status|สถานะ|due|กำหนดส่ง|อ้างอิงเวลา|timestamp|time|ref|estimate)/i.test(
        s.headerPlain
      );
    const isOwnerHeader = /(?:owner|ผู้รับผิดชอบ|assignee|ผู้ดำเนินการ)/i.test(s.headerPlain);

    if (isShortMetaHeader && s.p75Cell <= 24) {
      return Math.min(78, Math.max(48, Math.round(Math.max(s.headerLen, s.p75Cell) * 4.4 + 16)));
    }
    if (isOwnerHeader && s.p75Cell <= 24 && maxP75 >= s.p75Cell * 1.6) {
      return Math.min(92, Math.max(64, Math.round(Math.max(s.headerLen, s.p75Cell) * 4.4 + 16)));
    }
    if (s.maxCell <= 12 && s.headerLen <= 14 && maxP75 >= 26) {
      return Math.min(68, Math.max(46, Math.round(Math.max(s.headerLen, s.maxCell) * 4.5 + 16)));
    }
    return '*';
  });

  // Ensure at least one flex '*' column exists
  if (!widths.includes('*')) {
    let widestIdx = 0;
    for (let i = 1; i < stats.length; i += 1) {
      if (stats[i].p75Cell > stats[widestIdx].p75Cell) widestIdx = i;
    }
    widths[widestIdx] = '*';
  }

  // Keep fixed columns within 58% of printable width (511pt) so flex columns never get squished
  const MAX_FIXED_SUM = 296;
  let fixedSum = widths.reduce((sum, w) => (typeof w === 'number' ? sum + w : sum), 0);
  if (fixedSum > MAX_FIXED_SUM) {
    const scale = MAX_FIXED_SUM / fixedSum;
    for (let i = 0; i < widths.length; i += 1) {
      if (typeof widths[i] === 'number') {
        widths[i] = Math.max(24, Math.floor(widths[i] * scale));
      }
    }
  }

  return widths;
}

function buildGfmTableNode(headers, rows) {
  const widths = computeGfmTableWidths(headers, rows);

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

function buildHeaderCard({
  meeting,
  orgName,
  templateShortLabel,
  participantsText,
  logoAsset,
  defaultBrandLabel = 'Along Meeting · Meeting Report',
  updatedLabel = 'อัปเดตสรุปล่าสุด',
  updatedValue = null,
}) {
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
    text: segmentThaiText((orgName || defaultBrandLabel).toUpperCase()),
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

  const resolvedUpdated = updatedValue || formatThaiDateTime(meeting.summaryUpdatedAt || meeting.updatedAt);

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
                  metaCell(updatedLabel, resolvedUpdated),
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

function buildMarkdownH2Heading(title, count = null) {
  const cleanTitle = String(title || '').trim();
  let displayTitle = cleanTitle;
  if (Number.isInteger(count) && count > 0) {
    const alreadyHasCount = new RegExp(`\\(${count}\\)\\s*$`).test(cleanTitle);
    if (!alreadyHasCount) {
      displayTitle = `${cleanTitle} (${count})`;
    }
  }
  return {
    margin: [0, 10, 0, 5],
    unbreakable: true,
    stack: [
      {
        text: parseInlineMarkdownRuns(displayTitle, {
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
  };
}

function buildDecisionCards(decisions) {
  return decisions.map((decision, idx) => ({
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
  }));
}

function buildTimestampCellContent(rawTimestamp, rowBg) {
  const clean = stripInlineMarkdownPlain(rawTimestamp || '');
  if (!clean || clean === '-' || clean === '—') {
    return { text: '—', alignment: 'center', fontSize: 8, color: COLOR_SLATE_400, fillColor: rowBg };
  }
  const tsMatches = clean.match(/\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?/g);
  if (tsMatches && tsMatches.length > 0) {
    const runs = [];
    tsMatches.forEach((ts, idx) => {
      if (idx > 0) runs.push('\n');
      const normalized = ts.replace(/\s*[–-]\s*/g, '-');
      runs.push({
        text: `\u00A0${normalized}\u00A0`,
        font: FONT_MONO,
        fontSize: 7.5,
        color: COLOR_SLATE_700,
        background: COLOR_SLATE_100,
      });
    });
    return { text: runs, alignment: 'center', lineHeight: 1.45, fillColor: rowBg };
  }
  return {
    text: isAsciiOnly(clean) ? clean : segmentThaiText(clean, { preserveShort: true }),
    font: isAsciiOnly(clean) ? FONT_MONO : FONT_MAIN,
    fontSize: 7.8,
    color: COLOR_SLATE_700,
    alignment: 'center',
    fillColor: rowBg,
  };
}

function buildActionItemsTable(actionItems) {
  const hasTimestamps = actionItems.some((item) => Boolean(String(item?.timestamp || '').trim()));
  const headerRow = [
    { text: '#', bold: true, fontSize: 8.2, alignment: 'center', fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
    { text: segmentThaiText('งานที่ต้องดำเนินการ (Task)'), bold: true, fontSize: 8.2, fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
    { text: segmentThaiText('ผู้รับผิดชอบ'), bold: true, fontSize: 8.2, fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
    { text: segmentThaiText('กำหนดส่ง'), bold: true, fontSize: 8.2, fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
    { text: segmentThaiText('ความสำคัญ'), bold: true, fontSize: 8.2, alignment: 'center', fillColor: COLOR_SLATE_100, color: COLOR_SLATE_900 },
    ...(hasTimestamps
      ? [
          {
            text: segmentThaiText('อ้างอิงเวลา'),
            bold: true,
            fontSize: 8.2,
            alignment: 'center',
            fillColor: COLOR_SLATE_100,
            color: COLOR_SLATE_900,
          },
        ]
      : []),
  ];

  const bodyRows = actionItems.map((item, idx) => {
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
      ...(hasTimestamps ? [buildTimestampCellContent(item.timestamp, rowBg)] : []),
    ];
  });

  return {
    margin: [0, 2, 0, 10],
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: hasTimestamps ? [22, '*', 76, 56, 48, 60] : [24, '*', 90, 66, 56],
      body: [headerRow, ...bodyRows],
    },
    layout: {
      hLineWidth: (idx) => (idx === 0 || idx === 1 ? 0.8 : 0.5),
      vLineWidth: () => 0.5,
      hLineColor: (idx) => (idx <= 1 ? COLOR_SLATE_300 : COLOR_SLATE_200),
      vLineColor: () => COLOR_SLATE_200,
      paddingLeft: () => 5.5,
      paddingRight: () => 5.5,
      paddingTop: () => 5.5,
      paddingBottom: () => 5.5,
    },
  };
}

function buildBookmarksTable(bookmarks) {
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

  return {
    margin: [0, 2, 0, 8],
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
  };
}

const GENERIC_PARTICIPANT_RE =
  /^(?:—|-|me(?:\s*\(mic\))?|participant(?:\(s\)|s)?|speaker(?:\s*\d+)?)$/i;

function isGenericParticipantsText(text) {
  const parts = String(text || '')
    .split(/[,、]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return true;
  return parts.every((p) => GENERIC_PARTICIPANT_RE.test(p));
}

function extractLeadingSummaryMeta(markdown) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  let metaLineIdx = -1;
  let participants = null;
  let seenH1 = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (!seenH1 && /^#\s+/.test(trimmed)) {
      seenH1 = true;
      continue;
    }
    if (/^#{2,4}\s+/.test(trimmed)) break;

    const plainLine = stripInlineMarkdownPlain(trimmed.replace(/^[-*+]\s+/, ''));
    if (plainLine.includes('|')) {
      const hasDate = /(?:วันที่|date)\s*:/i.test(plainLine);
      const hasDuration = /(?:ระยะเวลา|duration)\s*:/i.test(plainLine);
      const hasParticipants = /(?:ผู้เข้าร่วม|participants?|attendees?)\s*:/i.test(plainLine);
      if ([hasDate, hasDuration, hasParticipants].filter(Boolean).length >= 2) {
        metaLineIdx = i;
        const segments = plainLine.split('|').map((s) => s.trim());
        const partSeg = segments.find((s) => /^(?:ผู้เข้าร่วม|participants?|attendees?)\s*:/i.test(s));
        if (partSeg) {
          let rawVal = partSeg.replace(/^(?:ผู้เข้าร่วม|participants?|attendees?)\s*:/i, '').trim();
          // Strip leading generic prefix like "Participant(s) — ..." when actual names follow
          const prefixMatch = rawVal.match(
            /^(?:me(?:\s*\(mic\))?(?:\s*,\s*)?)?(?:participant(?:\(s\)|s)?|speaker(?:\s*\d+)?)\s*[—–\-:]\s*(.+)$/i
          );
          if (prefixMatch && prefixMatch[1].trim()) {
            rawVal = prefixMatch[1].trim();
          }
          if (rawVal) participants = rawVal;
        }
      }
    }
    break;
  }

  if (metaLineIdx === -1) {
    return { cleanedMarkdown: String(markdown || ''), participants: null };
  }

  const remaining = [...lines.slice(0, metaLineIdx), ...lines.slice(metaLineIdx + 1)];
  return { cleanedMarkdown: remaining.join('\n'), participants };
}

function classifySummarySectionKind(headingText) {
  const plain = stripInlineMarkdownPlain(headingText);
  if (/(?:action\s+items?|committed\s*\/?\s*new\s+tasks?|follow-?up.*tasks?|รายการงานติดตาม|งานที่ต้องดำเนินการ)/i.test(plain)) {
    return 'action_items';
  }
  if (/(?:key\s+decisions|architectural\s+decisions|decisions?(?:\s*&\s*scope\s*changes)?|\badr\b|มติ(?:ที่ประชุม)?)/i.test(plain)) {
    return 'decisions';
  }
  if (/(?:bookmarks?|key\s+highlights?|customer\s+quotes?|โน้ตสำคัญ)/i.test(plain)) {
    return 'bookmarks';
  }
  return null;
}

function splitSummarySections(markdown) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const preambleLines = [];
  const sections = [];
  let current = null;
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      if (current) current.bodyLines.push(line);
      else preambleLines.push(line);
      continue;
    }

    if (!inFence) {
      const h2Match = trimmed.match(/^##\s+(.+)$/);
      if (h2Match) {
        const headingText = h2Match[1].trim();
        current = {
          headingText,
          kind: classifySummarySectionKind(headingText),
          bodyLines: [],
        };
        sections.push(current);
        continue;
      }
    }

    if (current) current.bodyLines.push(line);
    else preambleLines.push(line);
  }

  return { preambleLines, sections };
}

function tokenizeForSimilarity(text) {
  const clean = stripInlineMarkdownPlain(text)
    .toLowerCase()
    .replace(/\[\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim();
  if (!clean) return new Set();
  const seg = getThaiSegmenter();
  if (seg && THAI_REGEX.test(clean)) {
    const tokens = new Set();
    for (const { segment } of seg.segment(clean)) {
      const t = segment.trim();
      if (t.length >= 2) tokens.add(t);
    }
    return tokens;
  }
  return new Set(clean.split(/\s+/).filter((t) => t.length >= 2));
}

function tokenOverlapScore(a, b) {
  const normA = stripInlineMarkdownPlain(a).toLowerCase().replace(/\s+/g, ' ');
  const normB = stripInlineMarkdownPlain(b).toLowerCase().replace(/\s+/g, ' ');
  if (!normA || !normB) return 0;
  if (normA === normB || normA.includes(normB) || normB.includes(normA)) return 1;
  const setA = tokenizeForSimilarity(normA);
  const setB = tokenizeForSimilarity(normB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter += 1;
  }
  return inter / Math.min(setA.size, setB.size);
}

function extractActionTableRows(bodyLines) {
  for (let i = 0; i < bodyLines.length; i += 1) {
    const line = bodyLines[i];
    if (line.includes('|') && i + 1 < bodyLines.length && isTableDivider(bodyLines[i + 1])) {
      const headers = parseTableRow(line);
      const taskColIdx = Math.max(
        0,
        headers.findIndex((h) => /(?:งาน|task|action|รายการ|activity)/i.test(stripInlineMarkdownPlain(h)))
      );
      const tsColIdx = headers.findIndex((h) =>
        /(?:อ้างอิง|เวลา|time|timestamp|ref)/i.test(stripInlineMarkdownPlain(h))
      );
      const rows = [];
      let j = i + 2;
      while (j < bodyLines.length && bodyLines[j].trim() && bodyLines[j].includes('|')) {
        const cells = parseTableRow(bodyLines[j]);
        rows.push({
          task: cells[taskColIdx] || '',
          timestamp: tsColIdx >= 0 ? cells[tsColIdx] || '' : '',
        });
        j += 1;
      }
      return { startIdx: i, endIdx: j, rows };
    }
  }
  return null;
}

function enrichActionItemsWithTimestamps(actionItems, mdRows) {
  if (!Array.isArray(actionItems) || actionItems.length === 0) return [];
  if (!Array.isArray(mdRows) || mdRows.length === 0) return actionItems;

  const usedMd = new Set();
  return actionItems.map((item, idx) => {
    if (item && String(item.timestamp || '').trim()) return item;

    let matchedRow = null;
    if (
      mdRows.length === actionItems.length &&
      !usedMd.has(idx) &&
      tokenOverlapScore(item?.title || '', mdRows[idx]?.task || '') >= 0.25
    ) {
      matchedRow = mdRows[idx];
      usedMd.add(idx);
    } else {
      let bestScore = 0;
      let bestIdx = -1;
      for (let m = 0; m < mdRows.length; m += 1) {
        if (usedMd.has(m)) continue;
        const score = tokenOverlapScore(item?.title || '', mdRows[m]?.task || '');
        if (score > bestScore) {
          bestScore = score;
          bestIdx = m;
        }
      }
      if (bestIdx >= 0 && bestScore >= 0.4) {
        matchedRow = mdRows[bestIdx];
        usedMd.add(bestIdx);
      }
    }

    const ts = matchedRow ? stripInlineMarkdownPlain(matchedRow.timestamp) : '';
    return ts && ts !== '-' && ts !== '—' ? { ...item, timestamp: ts } : item;
  });
}

function stripPrimarySectionBlock(bodyLines, mode) {
  if (mode === 'action_items') {
    const tableInfo = extractActionTableRows(bodyLines);
    if (tableInfo) {
      return [...bodyLines.slice(0, tableInfo.startIdx), ...bodyLines.slice(tableInfo.endIdx)];
    }
  }

  // Strip the primary top-level list block before any H3/H4 subheading; keep subsections and non-list notes
  const kept = [];
  let inSubsection = false;
  let strippedList = false;
  let inFence = false;

  for (let i = 0; i < bodyLines.length; i += 1) {
    const line = bodyLines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      kept.push(line);
      continue;
    }
    if (!inFence && /^#{3,4}\s+/.test(trimmed)) {
      inSubsection = true;
      kept.push(line);
      continue;
    }
    if (!inFence && !inSubsection && (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed))) {
      strippedList = true;
      continue;
    }
    if (!inFence && !inSubsection && strippedList && !trimmed) {
      continue;
    }
    kept.push(line);
  }

  return kept;
}

function filterDuplicateBookmarkLines(bodyLines, bookmarks) {
  if (!Array.isArray(bookmarks) || bookmarks.length === 0) return bodyLines;

  return bodyLines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    // Remove "no bookmarks recorded" placeholder when actual live bookmarks exist
    if (/^\(?ไม่มี\s*Bookmark/i.test(stripInlineMarkdownPlain(trimmed))) {
      return false;
    }
    if (!/^[-*+]\s+/.test(trimmed) && !/^\d+\.\s+/.test(trimmed)) {
      return true;
    }
    const lineBody = trimmed.replace(/^(?:[-*+]|\d+\.)\s+/, '');
    const lineTsMatch = lineBody.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
    const lineTs = lineTsMatch ? lineTsMatch[1] : null;

    for (const bm of bookmarks) {
      const bmTs = sanitizePdfText(bm.timestamp || formatTimestamp(bm.timeSec)).trim();
      const score = tokenOverlapScore(lineBody, bm.text || '');
      if (score >= 0.55) return false;
      if (lineTs && bmTs && lineTs === bmTs && score >= 0.3) return false;
    }
    return true;
  });
}

function buildTranscriptDialogueNodes(meeting) {
  const speakersMap = meeting.speakers || {};
  const segments = Array.isArray(meeting.transcriptSegments) ? meeting.transcriptSegments : [];
  if (segments.length === 0) {
    if (meeting.transcriptMarkdown && meeting.transcriptMarkdown.trim()) {
      return markdownToPdfNodes(meeting.transcriptMarkdown, { stripFirstH1: true });
    }
    return [{ text: segmentThaiText('ไม่มีเนื้อหาบทสนทนา'), color: COLOR_SLATE_400, margin: [0, 0, 0, 8] }];
  }

  const sessions = Array.isArray(meeting.sessions) ? meeting.sessions : [];
  const sessionMap = new Map(sessions.map((s) => [s.sessionIndex || 1, s]));
  const distinctSessions = new Set(segments.map((s) => s.sessionIndex || 1));
  const isMultiRound = sessions.length > 1 || distinctSessions.size > 1;

  const nodes = [];
  let lastSession = null;

  segments.forEach((seg) => {
    const sIdx = seg.sessionIndex || 1;
    if (isMultiRound && sIdx !== lastSession) {
      const sess = sessionMap.get(sIdx);
      const parts = [`รอบที่ ${sIdx}`];
      if (sess?.recordedAt) parts.push(formatThaiDateTime(sess.recordedAt));
      if (sess?.durationSec > 0) parts.push(formatDurationHuman(sess.durationSec));
      nodes.push({
        margin: [0, lastSession === null ? 2 : 10, 0, 6],
        unbreakable: true,
        stack: [
          {
            text: segmentThaiText(parts.join(' · ')),
            font: FONT_SEMI,
            fontSize: 8.5,
            bold: true,
            color: COLOR_SLATE_700,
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
                lineWidth: 0.65,
                lineColor: COLOR_SLATE_200,
              },
            ],
          },
        ],
      });
      lastSession = sIdx;
    }

    const speakerLabel = speakersMap[seg.speakerKey] || seg.speakerKey || 'Speaker';
    const ts = `${formatTimestamp(seg.startSec)} - ${formatTimestamp(seg.endSec)}`;
    nodes.push({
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

  return nodes;
}

function buildPageHeaderFooter({ orgName, title, footerText }) {
  const headerLeft = segmentThaiText(truncateText(orgName || 'Along Meeting', 42));
  const headerRight = segmentThaiText(truncateText(title || 'Meeting Report', 54));
  const footerLeft = segmentThaiText(
    truncateText(footerText || `สร้างเมื่อ ${formatThaiDateTime(new Date().toISOString())}`, 72)
  );

  return {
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
  };
}

/**
 * Build a standalone Executive A4 PDF document definition for a meeting transcript (transcript.pdf).
 */
export function buildTranscriptDocDefinition({
  meeting,
  branding = {},
  logoAsset = null,
} = {}) {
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

  const bookmarks = Array.isArray(meeting.bookmarks) ? meeting.bookmarks : [];
  const content = [];

  content.push(
    buildHeaderCard({
      meeting,
      orgName,
      templateShortLabel: 'บทสนทนาฉบับเต็ม',
      participantsText,
      logoAsset,
      defaultBrandLabel: 'Along Meeting · Full Transcript',
      updatedLabel: 'อัปเดตบทสนทนาล่าสุด',
      updatedValue: formatThaiDateTime(
        meeting.speakersUpdatedAt && meeting.transcriptUpdatedAt
          ? meeting.speakersUpdatedAt > meeting.transcriptUpdatedAt
            ? meeting.speakersUpdatedAt
            : meeting.transcriptUpdatedAt
          : meeting.transcriptUpdatedAt || meeting.speakersUpdatedAt || meeting.updatedAt
      ),
    })
  );

  if (bookmarks.length > 0) {
    content.push(buildSectionHeading('BOOKMARKS & LIVE NOTES', `โน้ตสำคัญระหว่างประชุม (${bookmarks.length})`));
    content.push(buildBookmarksTable(bookmarks));
  }

  content.push(
    buildSectionHeading(
      'FULL TRANSCRIPT',
      segments.length > 0 ? `บทสนทนาฉบับเต็ม (${segments.length} ช่วง)` : 'บทสนทนาฉบับเต็ม'
    )
  );
  content.push(...buildTranscriptDialogueNodes(meeting));

  const { header, footer } = buildPageHeaderFooter({
    orgName,
    title: meeting.title || 'Meeting Transcript',
    footerText,
  });

  return {
    pageSize: 'A4',
    pageMargins: [42, 46, 42, 46],
    info: {
      title: sanitizePdfText(`${meeting.title || 'Meeting'} — Full Transcript`),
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
    header,
    footer,
    content,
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
  let participantsText = participantLabels.length > 0 ? participantLabels.join(', ') : '—';

  const { cleanedMarkdown, participants: metaParticipants } = extractLeadingSummaryMeta(
    meeting.summaryMarkdown || ''
  );
  if (
    metaParticipants &&
    (isGenericParticipantsText(participantsText) || metaParticipants.length > participantsText.length)
  ) {
    participantsText = metaParticipants;
  }

  const decisions = Array.isArray(meeting.decisions) ? meeting.decisions.filter(Boolean) : [];
  const rawActionItems = Array.isArray(meeting.actionItems) ? meeting.actionItems : [];
  const bookmarks = Array.isArray(meeting.bookmarks) ? meeting.bookmarks : [];

  const { preambleLines, sections } = splitSummarySections(cleanedMarkdown);

  let placedDecisions = false;
  let placedActionItems = false;
  let placedBookmarks = false;
  let enrichedActionItems = rawActionItems;

  const summaryNodes = [];
  const preambleText = preambleLines.join('\n').trim();
  if (preambleText) {
    summaryNodes.push(...markdownToPdfNodes(preambleText, { stripFirstH1: true }));
  }

  for (const section of sections) {
    if (section.kind === 'decisions' && decisions.length > 0 && !placedDecisions) {
      placedDecisions = true;
      summaryNodes.push(buildMarkdownH2Heading(section.headingText, decisions.length));
      summaryNodes.push(...buildDecisionCards(decisions));
      const leftover = stripPrimarySectionBlock(section.bodyLines, 'decisions').join('\n').trim();
      if (leftover) {
        summaryNodes.push(...markdownToPdfNodes(leftover));
      }
      continue;
    }

    if (section.kind === 'action_items' && rawActionItems.length > 0 && !placedActionItems) {
      placedActionItems = true;
      const tableInfo = extractActionTableRows(section.bodyLines);
      enrichedActionItems = enrichActionItemsWithTimestamps(rawActionItems, tableInfo?.rows || []);
      summaryNodes.push(buildMarkdownH2Heading(section.headingText, enrichedActionItems.length));
      summaryNodes.push(buildActionItemsTable(enrichedActionItems));
      const leftover = stripPrimarySectionBlock(section.bodyLines, 'action_items').join('\n').trim();
      if (leftover) {
        summaryNodes.push(...markdownToPdfNodes(leftover));
      }
      continue;
    }

    if (section.kind === 'bookmarks' && bookmarks.length > 0 && !placedBookmarks) {
      placedBookmarks = true;
      summaryNodes.push(buildMarkdownH2Heading(section.headingText));
      summaryNodes.push(buildBookmarksTable(bookmarks));
      const remainingHighlights = filterDuplicateBookmarkLines(section.bodyLines, bookmarks)
        .join('\n')
        .trim();
      if (remainingHighlights) {
        summaryNodes.push(...markdownToPdfNodes(remainingHighlights));
      }
      continue;
    }

    // Regular Markdown section (or structured array empty)
    summaryNodes.push(buildMarkdownH2Heading(section.headingText));
    const bodyText = section.bodyLines.join('\n').trim();
    if (bodyText) {
      summaryNodes.push(...markdownToPdfNodes(bodyText));
    }
  }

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

  // Summary Section (with in-place upgraded Decisions / Action Items / Bookmarks)
  content.push(buildSectionHeading('MEETING SUMMARY', 'สรุปเนื้อหาการประชุม'));
  if (summaryNodes.length > 0) {
    content.push(...summaryNodes);
  } else {
    content.push({ text: segmentThaiText('ไม่มีเนื้อหาสรุป'), color: COLOR_SLATE_400, margin: [0, 0, 0, 8] });
  }

  // Fallback Key Decisions Section (only when not already placed in-place inside summary.md)
  if (!placedDecisions && decisions.length > 0) {
    content.push(buildSectionHeading('KEY DECISIONS', `มติที่ประชุม (${decisions.length})`));
    content.push(...buildDecisionCards(decisions));
  }

  // Fallback Action Items Section (only when not already placed in-place inside summary.md)
  if (!placedActionItems && enrichedActionItems.length > 0) {
    content.push(buildSectionHeading('ACTION ITEMS', `รายการงานติดตาม (${enrichedActionItems.length})`));
    content.push(buildActionItemsTable(enrichedActionItems));
  }

  // Fallback Bookmarks Section (only when not already merged into summary.md)
  if (!placedBookmarks && bookmarks.length > 0) {
    content.push(buildSectionHeading('BOOKMARKS & LIVE NOTES', `โน้ตสำคัญระหว่างประชุม (${bookmarks.length})`));
    content.push(buildBookmarksTable(bookmarks));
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
    content.push(...buildTranscriptDialogueNodes(meeting));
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
      kind: 'report',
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

export async function generateTranscriptPdf({
  projectPath,
  meetingId,
  branding = {},
  renderPdfFn = defaultRenderPdf,
} = {}) {
  const meeting = getMeeting(projectPath, meetingId, { includeContent: true });
  if (!meeting) {
    throw new Error(`Meeting not found: ${meetingId}`);
  }
  const hasStructuredSegments =
    Array.isArray(meeting.transcriptSegments) && meeting.transcriptSegments.length > 0;
  const hasRawTranscript = Boolean(String(meeting.transcriptMarkdown || '').trim());
  if (!meeting.hasTranscript && !hasStructuredSegments && !hasRawTranscript) {
    throw new Error('ยังไม่มีบทสนทนา (transcript.md) สำหรับสร้างไฟล์ PDF');
  }

  ensureMeetingsGitignore(projectPath);

  const warnings = [];
  let logoAsset = loadLogoAsset(branding?.pdfLogoPath || '');
  if (logoAsset.warning) {
    warnings.push(logoAsset.warning);
  }

  const nonce = crypto.randomBytes(6).toString('hex');
  const pdfPath = path.join(meeting.meetingDir, 'transcript.pdf');
  const tmpPdfPath = path.join(meeting.meetingDir, `transcript.${process.pid}.${nonce}.tmp.pdf`);

  try {
    let docDefinition = buildTranscriptDocDefinition({
      meeting,
      branding,
      logoAsset,
    });

    try {
      await renderPdfFn(docDefinition, tmpPdfPath);
    } catch (renderErr) {
      if (logoAsset?.ok && logoAsset.kind === 'svg') {
        try {
          if (fs.existsSync(tmpPdfPath)) fs.unlinkSync(tmpPdfPath);
        } catch {
          // ignore
        }
        warnings.push('ไม่สามารถเรนเดอร์โลโก้ SVG นี้ใน PDF ได้ (ข้ามโลโก้เพื่อสร้างรายงานต่อ)');
        logoAsset = { ok: false, warning: null };
        docDefinition = buildTranscriptDocDefinition({
          meeting,
          branding,
          logoAsset,
        });
        await renderPdfFn(docDefinition, tmpPdfPath);
      } else {
        throw renderErr;
      }
    }

    if (!fs.existsSync(tmpPdfPath)) {
      throw new Error('ไม่สามารถสร้างไฟล์ PDF บทสนทนาได้');
    }

    const stat = fs.statSync(tmpPdfPath);
    if (!stat.isFile() || stat.size < 100) {
      throw new Error('ไฟล์ PDF บทสนทนาที่สร้างขึ้นว่างเปล่าหรือไม่สมบูรณ์');
    }

    try {
      fs.renameSync(tmpPdfPath, pdfPath);
    } catch (renameErr) {
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
        throw new Error(
          'ไม่สามารถเขียนทับ transcript.pdf ได้เนื่องจากไฟล์กำลังถูกเปิดอยู่ในโปรแกรมอื่น กรุณาปิดไฟล์ PDF เดิมแล้วลองใหม่อีกครั้ง'
        );
      }
      throw renameErr;
    }

    const updatedAt = new Date().toISOString();
    const updatedMeeting = recordTranscriptPdfState(projectPath, meetingId, {
      updatedAt,
      error: null,
    });

    return {
      pdfPath,
      kind: 'transcript',
      sizeBytes: stat.size,
      updatedAt,
      includeTranscript: true,
      pdfEngine: PDF_ENGINE_ID,
      engineName: PDF_ENGINE_DISPLAY_NAME,
      warnings,
      meeting: updatedMeeting,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      recordTranscriptPdfState(projectPath, meetingId, { error: message });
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
