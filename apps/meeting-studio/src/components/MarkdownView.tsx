import type { ReactNode } from 'react';

export interface MarkdownViewProps {
  content: string;
  onTimestampClick?: (seconds: number, rawLabel: string) => void;
  suppressTitleMatch?: string;
}

export function parseTimestampToSeconds(raw: string): number | null {
  const firstPart = raw.split(/[–-]/)[0]?.trim() || '';
  const parts = firstPart.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function renderInline(
  text: string,
  onTimestampClick?: (seconds: number, rawLabel: string) => void
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /(\*\*[^*]+\*\*|`[^`]+`|\[\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key++} className="ms-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[') && token.endsWith(']')) {
      const label = token.slice(1, -1);
      const sec = parseTimestampToSeconds(label);
      if (onTimestampClick && sec !== null) {
        nodes.push(
          <button
            key={key++}
            type="button"
            className="ms-ts-chip interactive"
            title={`ไปยังบทสนทนาช่วง ${label}`}
            onClick={() => onTimestampClick(sec, label)}
          >
            {label}
          </button>
        );
      } else {
        nodes.push(
          <span key={key++} className="ms-ts-chip">
            {label}
          </span>
        );
      }
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function MarkdownView({
  content,
  onTimestampClick,
  suppressTitleMatch,
}: MarkdownViewProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  let seenFirstBlock = false;
  const normalizedMatch = suppressTitleMatch?.trim().toLowerCase() || '';

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push(<hr key={key++} className="ms-md-hr" />);
      seenFirstBlock = true;
      i += 1;
      continue;
    }

    // Headings
    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h4 key={key++} className="ms-md-h3">
          {renderInline(trimmed.slice(4), onTimestampClick)}
        </h4>
      );
      seenFirstBlock = true;
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h3 key={key++} className="ms-md-h2">
          {renderInline(trimmed.slice(3), onTimestampClick)}
        </h3>
      );
      seenFirstBlock = true;
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      const headingText = trimmed.slice(2).trim();
      const isDuplicateLeadingTitle =
        !seenFirstBlock &&
        normalizedMatch.length > 0 &&
        headingText.toLowerCase().includes(normalizedMatch);
      seenFirstBlock = true;
      if (!isDuplicateLeadingTitle) {
        blocks.push(
          <h2 key={key++} className="ms-md-h1">
            {renderInline(headingText, onTimestampClick)}
          </h2>
        );
      }
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote key={key++} className="ms-md-quote">
          {renderInline(quoteLines.join(' '), onTimestampClick)}
        </blockquote>
      );
      seenFirstBlock = true;
      continue;
    }

    // GFM Table
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim())
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="ms-table-wrap">
          <table className="ms-md-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx}>{renderInline(h, onTimestampClick)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx}>{renderInline(row[cIdx] || '', onTimestampClick)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      seenFirstBlock = true;
      continue;
    }

    // Unordered List
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="ms-md-list">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, onTimestampClick)}</li>
          ))}
        </ul>
      );
      seenFirstBlock = true;
      continue;
    }

    // Ordered List
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={key++} className="ms-md-list ordered">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, onTimestampClick)}</li>
          ))}
        </ol>
      );
      seenFirstBlock = true;
      continue;
    }

    // Paragraph
    const paraLines: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('> ') &&
      !/^[-*_]{3,}$/.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('|')
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={key++} className="ms-md-p">
        {renderInline(paraLines.join(' '), onTimestampClick)}
      </p>
    );
    seenFirstBlock = true;
  }

  return <div className="ms-md-doc">{blocks}</div>;
}
