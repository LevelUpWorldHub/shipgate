const ENTITY: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return ENTITY[entity.toLowerCase()] ?? full;
  });
}

export function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export interface HtmlSection {
  heading: string;
  body: string;
}

/** Split Confluence storage HTML into heading sections. Bounded input, linear scan. */
export function parseHtmlSections(html: string): HtmlSection[] {
  const source = html.slice(0, 200_000);
  const pattern = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi;
  const matches = [...source.matchAll(pattern)];
  if (matches.length === 0) {
    const body = stripTags(source);
    return body ? [{ heading: '', body }] : [];
  }
  const sections: HtmlSection[] = [];
  const preamble = stripTags(source.slice(0, matches[0].index ?? 0));
  if (preamble) sections.push({ heading: '', body: preamble });
  matches.forEach((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < matches.length ? (matches[index + 1].index ?? source.length) : source.length;
    sections.push({
      heading: stripTags(match[2] ?? ''),
      body: stripTags(source.slice(start, end)),
    });
  });
  return sections;
}

export function parseHtmlTable(html: string): string[][] {
  const source = html.slice(0, 200_000);
  const rows = [...source.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  return rows
    .map((row) =>
      [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => stripTags(cell[1] ?? '')),
    )
    .filter((row) => row.some((cell) => cell.length > 0));
}

export function sectionByHeading(sections: HtmlSection[], heading: string): HtmlSection | null {
  const want = heading.toLowerCase();
  return sections.find((section) => section.heading.toLowerCase() === want) ?? null;
}

export function extractAppliesTo(text: string): string | null {
  const match = text.match(/applies to:\s*v?(\d+\.\d+(?:\.\d+)?)/i);
  return match ? match[1] : null;
}

export function extractChangedPaths(text: string): string[] {
  const marker = text.match(/changed paths:?([\s\S]*)$/i);
  if (!marker) return [];
  const lines = marker[1]
    .split(/\n|•|·|(?<=\s)-\s+/)
    .map((line) => line.trim())
    .filter((line) => /[/.]/.test(line) && !/\s{2,}/.test(line) && line.length < 180);
  return [...new Set(lines.map((line) => line.replace(/^[-*]\s*/, '').trim()))].filter(Boolean);
}

interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
}

export function adfToText(value: unknown): string {
  const lines: string[] = [];
  const walk = (node: unknown, listItem: boolean) => {
    if (!node || typeof node !== 'object') return;
    const record = node as AdfNode;
    if (typeof record.text === 'string') {
      lines.push(listItem ? record.text : record.text);
    }
    const children = Array.isArray(record.content) ? record.content : [];
    if (record.type === 'listItem') {
      const text = children
        .map((child) => collect(child))
        .join(' ')
        .trim();
      if (text) lines.push(`- ${text}`);
      return;
    }
    if (record.type === 'heading') {
      const text = children.map((child) => collect(child)).join(' ').trim();
      if (text) lines.push(text);
      return;
    }
    children.forEach((child) => walk(child, false));
    if (record.type === 'paragraph') lines.push('\n');
  };
  const collect = (node: unknown): string => {
    if (!node || typeof node !== 'object') return '';
    const record = node as AdfNode;
    if (typeof record.text === 'string') return record.text;
    return (record.content ?? []).map((child) => collect(child)).join('');
  };
  walk(value, false);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function headingPresent(sections: HtmlSection[], heading: string): boolean {
  return sectionByHeading(sections, heading) !== null;
}
