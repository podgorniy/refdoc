import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { toString as mdastToString } from 'mdast-util-to-string';
import type {
  Root,
  Content,
  Table,
  TableRow,
  Heading,
  ListItem,
  Paragraph,
  Node,
} from 'mdast';
import {
  CustomCategoryConfig,
  DefinitionKind,
  HeadingItem,
  ResolvedRefdocConfig,
  ScannedFile,
} from './types.js';
import { slugify } from './utils.js';

export type CandidateFamilyHint = 'dashed' | 'compact' | 'bracket' | 'wiki' | 'custom';

export interface CandidateDefinition {
  rawId: string;
  familyHint: CandidateFamilyHint;
  customCategoryId?: string;
  docPath: string;
  line: number;
  endLine: number;
  kind: DefinitionKind;
  title: string;
  section?: string;
  excerptMd: string;
  /** Specificity weight before authority path boosts (e.g., single-cell table=100, heading=80, co-def=55, list=45). */
  baseWeight: number;
  /** Reference to the AST node so the renderer can stamp an exact DOM id on it. */
  nodeLine: number;
  nodeType: 'tableRow' | 'heading' | 'listItem' | 'paragraph';
  /** Context label hint (e.g. table header or H1/H2 title) to help auto-label categories. */
  contextLabelHint?: string;
}

export interface ParsedDoc {
  file: ScannedFile;
  ast: Root;
  title: string;
  summary: string;
  headings: HeadingItem[];
  candidateDefs: CandidateDefinition[];
  wordCount: number;
  lineCount: number;
}

const parser = unified().use(remarkParse).use(remarkGfm);

const DASHED_EXACT_RE = /^([A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*)$/;
const COMPACT_EXACT_RE = /^([A-Z]\d+(?:\.\d+)*)$/;
const BRACKET_EXACT_RE = /^(\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\])$/;
const WIKI_EXACT_RE = /^\[\[([^\[\]|#]+)(?:\|[^\[\]]+)?\]\]$/;

export function parseMarkdownAst(markdown: string): Root {
  return parser.parse(markdown) as Root;
}

function sliceRaw(content: string, node: Node): string {
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
  if (typeof start === 'number' && typeof end === 'number' && end >= start) {
    return content.slice(start, end);
  }
  return mdastToString(node);
}

function sliceTableCell(content: string, node: Node): string {
  return sliceRaw(content, node)
    .replace(/^\s*\|\s*/, '')
    .replace(/\s*\|\s*$/, '')
    .trim();
}

function stripOuterDecorators(text: string): string {
  let s = text.trim();
  // Iteratively unwrap matching **...**, __...__, `...`
  for (let i = 0; i < 3; i++) {
    if (s.startsWith('**') && s.endsWith('**') && s.length > 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('__') && s.endsWith('__') && s.length > 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith('`') && s.endsWith('`') && s.length > 2 && !s.slice(1, -1).includes('`')) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}

function matchExactToken(
  token: string,
  customCategories: CustomCategoryConfig[],
): { rawId: string; familyHint: CandidateFamilyHint; customCategoryId?: string } | null {
  const cleaned = stripOuterDecorators(token);
  if (!cleaned) return null;

  for (const cat of customCategories) {
    const re = new RegExp(`^(?:${cat.pattern})$`, cat.flags ?? '');
    if (re.test(cleaned)) {
      return { rawId: cleaned, familyHint: 'custom', customCategoryId: cat.id };
    }
  }

  if (DASHED_EXACT_RE.test(cleaned)) {
    return { rawId: cleaned, familyHint: 'dashed' };
  }
  if (COMPACT_EXACT_RE.test(cleaned)) {
    return { rawId: cleaned, familyHint: 'compact' };
  }
  if (BRACKET_EXACT_RE.test(cleaned)) {
    return { rawId: cleaned, familyHint: 'bracket' };
  }
  const wikiM = WIKI_EXACT_RE.exec(cleaned);
  if (wikiM) {
    return { rawId: `[[${wikiM[1].trim()}]]`, familyHint: 'wiki' };
  }
  return null;
}

/**
 * Extract leading bold/code ID from a cell or list item like:
 * - "**M2** scripts and agents"
 * - "**B1.** Import bypasses..."
 * - "**B1 (privacy)** — ..."
 * - "F-32 Missions: a job pursued..."
 */
function matchLeadingId(
  rawText: string,
  plainText: string,
  customCategories: CustomCategoryConfig[],
  allowPlainLeading: boolean,
): {
  rawId: string;
  familyHint: CandidateFamilyHint;
  customCategoryId?: string;
  restTitle: string;
} | null {
  const trimmedRaw = rawText.trim();
  const trimmedPlain = plainText.trim();

  // Pattern 1: Leading bold or backticked ID at start of raw markdown
  // e.g. "**M2** scripts and agents" or "**B1.** ..." or "**`[entry]`**" or "**B1 (privacy) — ...**"
  const boldStart = /^(?:\*\*|__)(`?[^*_]+?`?)(?:\*\*|__)(?:\s*[:—–.-]\s*|\s+|$)(.*)/s.exec(
    trimmedRaw,
  );
  if (boldStart) {
    const insideBold = boldStart[1].trim();
    const afterBold = boldStart[2].trim();
    // Exact token inside bold?
    const exact = matchExactToken(insideBold, customCategories);
    if (exact) {
      return { ...exact, restTitle: afterBold };
    }
    // Leading token inside bold like "**B1. Something**" or "**B1 (privacy) — ...**"
    const leadInBold = /^(`?\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\]`?|[A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*|[A-Z]\d+(?:\.\d+)*)(?:[.:]|\s*[—–(-]|\s+)(.*)$/s.exec(
      insideBold,
    );
    if (leadInBold) {
      const tok = matchExactToken(leadInBold[1], customCategories);
      if (tok) {
        const rest = (leadInBold[2] + (afterBold ? ' ' + afterBold : '')).trim();
        return { ...tok, restTitle: rest };
      }
    }
  }

  // Pattern 2: Leading backticked ID
  const codeStart = /^`([^`]+)`(?:\s*[:—–.-]\s*|\s+|$)(.*)/s.exec(trimmedRaw);
  if (codeStart) {
    const exact = matchExactToken(codeStart[1], customCategories);
    if (exact) {
      return { ...exact, restTitle: codeStart[2].trim() };
    }
  }

  // Pattern 3: Plain leading ID (used in headings like "## F-32 Missions" or "## M2 as built")
  if (allowPlainLeading) {
    // Check custom categories at start
    for (const cat of customCategories) {
      const re = new RegExp(`^(${cat.pattern})(?:\\s*[:—–-]\\s*|\\s+|$)(.*)$`, (cat.flags ?? '') + 's');
      const m = re.exec(trimmedPlain);
      if (m) {
        return {
          rawId: m[1].trim(),
          familyHint: 'custom',
          customCategoryId: cat.id,
          restTitle: m[2].trim(),
        };
      }
    }

    const plainLead = /^([A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*|[A-Z]\d+(?:\.\d+)*)(?:\s*[:—–-]\s*|\s+|$)(.*)$/s.exec(
      trimmedPlain,
    );
    if (plainLead) {
      const tok = matchExactToken(plainLead[1], customCategories);
      if (tok) {
        return { ...tok, restTitle: plainLead[2].trim() };
      }
    }
  }

  return null;
}

/**
 * Match trailing parenthetical ID in a heading, e.g.:
 * "## From typed text to a custom `[agent]` (`F-31`)"
 * "## As built (M2.2)"
 */
function matchTrailingParenId(
  plainHeading: string,
  customCategories: CustomCategoryConfig[],
): { rawId: string; familyHint: CandidateFamilyHint; customCategoryId?: string } | null {
  const m = /\(([^()]{1,40})\)\s*$/.exec(plainHeading.trim());
  if (!m) return null;
  const inner = m[1].trim();
  return matchExactToken(inner, customCategories);
}

function buildTableExcerpt(
  headers: string[],
  rawCells: string[],
  idColIdx: number,
  subtitleFromIdCell: string,
  groupPrefix?: string,
): { title: string; excerptMd: string } {
  const remaining: { header: string; value: string }[] = [];
  for (let c = 0; c < rawCells.length; c++) {
    if (c === idColIdx) continue;
    if (idColIdx === 1 && c === 0) continue; // group column handled via groupPrefix
    const val = rawCells[c].trim();
    if (!val || val === '—' || val === '-') continue;
    remaining.push({ header: (headers[c] ?? '').trim(), value: val });
  }

  let title = subtitleFromIdCell;
  const parts: string[] = [];

  if (remaining.length === 0) {
    return { title, excerptMd: title };
  }

  if (remaining.length === 1) {
    if (!title) {
      // Single description column (like model.md or glossary.md)
      return {
        title: '',
        excerptMd: groupPrefix ? `*${groupPrefix}* — ${remaining[0].value}` : remaining[0].value,
      };
    }
    return {
      title,
      excerptMd: `**${title}** — ${remaining[0].value}`,
    };
  }

  // Multiple columns (e.g. features.md: Feature | As data in the model | Needs | Cases | Status
  // or cases/*.md: Case | From | Expected in the model | Outcome)
  let startIdx = 0;
  if (!title && remaining[0].value.length <= 160) {
    title = remaining[0].value;
    startIdx = 1;
  }

  if (title) {
    parts.push(`**${title}**`);
  }

  // Look for a primary long description column vs short metadata columns
  const metaItems: string[] = [];
  for (let i = startIdx; i < remaining.length; i++) {
    const { header, value } = remaining[i];
    if (value.length > 60 || /as data|expected|what|meaning|delivers|how|detail/i.test(header)) {
      parts.push(header && parts.length > 1 ? `**${header}:** ${value}` : value);
    } else {
      metaItems.push(header ? `**${header}:** ${value}` : value);
    }
  }

  if (groupPrefix) {
    metaItems.unshift(`**Group:** ${groupPrefix}`);
  }
  if (metaItems.length > 0) {
    parts.push(metaItems.join(' · '));
  }

  return { title: stripOuterDecorators(title), excerptMd: parts.join('\n\n') };
}

function extractSectionExcerpt(
  children: Content[],
  headingIdx: number,
  headingDepth: number,
  rawContent: string,
  maxChars = 750,
): { excerptMd: string; endLine: number } {
  const headingNode = children[headingIdx];
  const parts: string[] = [];
  let total = 0;
  let endLine = headingNode.position?.end?.line ?? headingNode.position?.start?.line ?? 1;

  for (let i = headingIdx + 1; i < children.length; i++) {
    const child = children[i];
    if (child.type === 'heading' && child.depth <= headingDepth) break;
    if (child.type === 'heading' && parts.length > 0) break;

    const raw = sliceRaw(rawContent, child).trim();
    if (!raw) continue;

    // For a table right under a heading (like ## F-32 Missions -> | F-32.1 | ... |),
    // summarize instead of dumping a huge 20-row table into the hover card
    if (child.type === 'table') {
      const rowCount = Math.max(0, child.children.length - 1);
      if (parts.length === 0) {
        parts.push(`*Defines ${rowCount} item${rowCount === 1 ? '' : 's'} in this section.*`);
      }
      endLine = child.position?.end?.line ?? endLine;
      break;
    }

    if (total + raw.length > maxChars && parts.length > 0) {
      break;
    }
    if (raw.length > maxChars) {
      parts.push(raw.slice(0, maxChars).trimEnd() + '…');
      endLine = child.position?.end?.line ?? endLine;
      break;
    }
    parts.push(raw);
    total += raw.length;
    endLine = child.position?.end?.line ?? endLine;
    if (parts.length >= 2) break;
  }

  return { excerptMd: parts.join('\n\n'), endLine };
}

export function parseDocument(file: ScannedFile, config: ResolvedRefdocConfig): ParsedDoc {
  const ast = parseMarkdownAst(file.content);
  const headings: HeadingItem[] = [];
  const slugCounts = new Map<string, number>();
  const candidateDefs: CandidateDefinition[] = [];

  let docTitle = '';
  let docSummary = '';
  let currentHeadingText = '';

  const children = ast.children as Content[];

  // First pass over top-level children for headings, title, summary, tables, lists, paragraphs
  for (let i = 0; i < children.length; i++) {
    const node = children[i];

    if (node.type === 'heading') {
      const h = node as Heading;
      const text = mdastToString(h).trim();
      const baseSlug = slugify(text);
      const count = slugCounts.get(baseSlug) ?? 0;
      slugCounts.set(baseSlug, count + 1);
      const slug = count === 0 ? baseSlug : `${baseSlug}-${count + 1}`;
      const line = h.position?.start?.line ?? 1;

      headings.push({ depth: h.depth, text, slug, line });
      if (h.depth === 1 && !docTitle) {
        docTitle = text;
      }
      currentHeadingText = text;

      const rawHeadingText = sliceRaw(file.content, h).replace(/^#{1,6}\s+/, '').trim();
      const lead = matchLeadingId(rawHeadingText, text, config.categories, true);
      if (lead) {
        const sec = extractSectionExcerpt(children, i, h.depth, file.content);
        const excerpt = sec.excerptMd
          ? `**${text}**\n\n${sec.excerptMd}`
          : `**${text}**`;
        candidateDefs.push({
          rawId: lead.rawId,
          familyHint: lead.familyHint,
          customCategoryId: lead.customCategoryId,
          docPath: file.relPath,
          line,
          endLine: sec.endLine,
          kind: 'heading',
          title: lead.restTitle || text,
          section: docTitle || undefined,
          excerptMd: excerpt,
          baseWeight: h.depth === 1 ? 75 : 85,
          nodeLine: line,
          nodeType: 'heading',
          contextLabelHint: docTitle || file.relPath,
        });
      } else {
        const paren = matchTrailingParenId(text, config.categories);
        if (paren) {
          const sec = extractSectionExcerpt(children, i, h.depth, file.content);
          const excerpt = sec.excerptMd
            ? `**${text}**\n\n${sec.excerptMd}`
            : `**${text}**`;
          candidateDefs.push({
            rawId: paren.rawId,
            familyHint: paren.familyHint,
            customCategoryId: paren.customCategoryId,
            docPath: file.relPath,
            line,
            endLine: sec.endLine,
            kind: 'heading',
            title: text,
            section: docTitle || undefined,
            excerptMd: excerpt,
            baseWeight: 65,
            nodeLine: line,
            nodeType: 'heading',
            contextLabelHint: docTitle || file.relPath,
          });
        }
      }
      continue;
    }

    if (node.type === 'paragraph') {
      const p = node as Paragraph;
      const plain = mdastToString(p).trim();
      if (!docSummary && plain.length > 0) {
        docSummary = plain.length > 260 ? plain.slice(0, 259).trimEnd() + '…' : plain;
      }
      // Check bold-leading paragraph definition like "**B1. Import bypasses...**"
      const rawP = sliceRaw(file.content, p).trim();
      const lead = matchLeadingId(rawP, plain, config.categories, false);
      if (lead) {
        const line = p.position?.start?.line ?? 1;
        const endLine = p.position?.end?.line ?? line;
        candidateDefs.push({
          rawId: lead.rawId,
          familyHint: lead.familyHint,
          customCategoryId: lead.customCategoryId,
          docPath: file.relPath,
          line,
          endLine,
          kind: 'list',
          title: lead.restTitle.slice(0, 120),
          section: currentHeadingText || undefined,
          excerptMd: rawP.length > 700 ? rawP.slice(0, 699).trimEnd() + '…' : rawP,
          baseWeight: 48,
          nodeLine: line,
          nodeType: 'paragraph',
          contextLabelHint: currentHeadingText || docTitle,
        });
      }
      continue;
    }

    if (node.type === 'table') {
      const table = node as Table;
      if (table.children.length < 2) continue;
      const headerRow = table.children[0] as TableRow;
      const headers = headerRow.children.map((c) => mdastToString(c).trim());
      let lastCol0Group = '';

      for (let r = 1; r < table.children.length; r++) {
        const row = table.children[r] as TableRow;
        const rawCells = row.children.map((c) => sliceTableCell(file.content, c));
        const plainCells = row.children.map((c) => mdastToString(c).trim());
        const line = row.position?.start?.line ?? 1;
        const endLine = row.position?.end?.line ?? line;

        if (plainCells[0]) {
          lastCol0Group = plainCells[0];
        }

        // Reject comma-heavy multi-ID summary rows like "F-01.6, F-02.3, F-05.4, ..."
        const col0Commas = (plainCells[0] ?? '').split(',').length;
        if (col0Commas >= 4) {
          continue;
        }

        // Try col 0 exact match first
        let matched = false;
        if (rawCells[0]) {
          const exact0 = matchExactToken(rawCells[0], config.categories);
          if (exact0) {
            const { title, excerptMd } = buildTableExcerpt(headers, rawCells, 0, '');
            candidateDefs.push({
              ...exact0,
              docPath: file.relPath,
              line,
              endLine,
              kind: 'table',
              title,
              section: currentHeadingText || undefined,
              excerptMd,
              baseWeight: 100,
              nodeLine: line,
              nodeType: 'tableRow',
              contextLabelHint: currentHeadingText || headers[0] || docTitle,
            });
            matched = true;
          } else {
            // Try leading bold/code ID in col 0 (e.g. "**M2** scripts and agents")
            const lead0 = matchLeadingId(rawCells[0], plainCells[0], config.categories, false);
            if (lead0) {
              const { title, excerptMd } = buildTableExcerpt(
                headers,
                rawCells,
                0,
                lead0.restTitle,
              );
              candidateDefs.push({
                rawId: lead0.rawId,
                familyHint: lead0.familyHint,
                customCategoryId: lead0.customCategoryId,
                docPath: file.relPath,
                line,
                endLine,
                kind: 'table',
                title,
                section: currentHeadingText || undefined,
                excerptMd,
                baseWeight: 95,
                nodeLine: line,
                nodeType: 'tableRow',
                contextLabelHint: headers[0] || currentHeadingText || docTitle,
              });
              matched = true;
            } else if (col0Commas === 2 || col0Commas === 3) {
              // 2-3 co-defined bracketed terms in glossary like "**`[claim]`, `[support]`**"
              const parts = rawCells[0].split(',').map((s) => s.trim());
              const subMatches = parts
                .map((p) => matchExactToken(p, config.categories))
                .filter((x): x is NonNullable<typeof x> => x !== null && x.familyHint === 'bracket');
              if (subMatches.length >= 1) {
                const { title, excerptMd } = buildTableExcerpt(headers, rawCells, 0, '');
                for (const sm of subMatches) {
                  candidateDefs.push({
                    ...sm,
                    docPath: file.relPath,
                    line,
                    endLine,
                    kind: 'table',
                    title,
                    section: currentHeadingText || undefined,
                    excerptMd,
                    baseWeight: 70, // lower than single-ID rows so model.md wins primary
                    nodeLine: line,
                    nodeType: 'tableRow',
                    contextLabelHint: currentHeadingText || headers[0] || docTitle,
                  });
                }
                matched = true;
              }
            }
          }
        }

        // Try col 1 if col 0 wasn't an ID (e.g. model.md: "| Kernel | **`[entry]`** | ... |")
        if (!matched && rawCells.length >= 3 && rawCells[1]) {
          const exact1 = matchExactToken(rawCells[1], config.categories);
          if (exact1) {
            const { title, excerptMd } = buildTableExcerpt(
              headers,
              rawCells,
              1,
              '',
              lastCol0Group || undefined,
            );
            candidateDefs.push({
              ...exact1,
              docPath: file.relPath,
              line,
              endLine,
              kind: 'table',
              title,
              section: lastCol0Group || currentHeadingText || undefined,
              excerptMd,
              baseWeight: 100,
              nodeLine: line,
              nodeType: 'tableRow',
              contextLabelHint: currentHeadingText || headers[1] || docTitle,
            });
          }
        }
      }
      continue;
    }

    if (node.type === 'list') {
      for (const item of node.children as ListItem[]) {
        const firstChild = item.children[0];
        if (!firstChild || firstChild.type !== 'paragraph') continue;
        const rawFirst = sliceRaw(file.content, firstChild).trim();
        const plainFirst = mdastToString(firstChild).trim();
        const lead = matchLeadingId(rawFirst, plainFirst, config.categories, false);
        if (lead) {
          const line = item.position?.start?.line ?? 1;
          const endLine = item.position?.end?.line ?? line;
          const rawItem = sliceRaw(file.content, item).trim();
          candidateDefs.push({
            rawId: lead.rawId,
            familyHint: lead.familyHint,
            customCategoryId: lead.customCategoryId,
            docPath: file.relPath,
            line,
            endLine,
            kind: 'list',
            title: lead.restTitle.slice(0, 120),
            section: currentHeadingText || undefined,
            excerptMd: rawItem.length > 700 ? rawItem.slice(0, 699).trimEnd() + '…' : rawItem,
            baseWeight: 50,
            nodeLine: line,
            nodeType: 'listItem',
            contextLabelHint: currentHeadingText || docTitle,
          });
        }
      }
    }
  }

  const lines = file.content.split('\n');
  const words = file.content.trim() ? file.content.trim().split(/\s+/).length : 0;

  return {
    file,
    ast,
    title: docTitle || file.relPath.split('/').pop()?.replace(/\.md$/i, '') || file.relPath,
    summary: docSummary,
    headings,
    candidateDefs,
    wordCount: words,
    lineCount: lines.length,
  };
}
