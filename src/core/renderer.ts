import path from 'node:path';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { visit, SKIP } from 'unist-util-visit';
import { toString as mdastToString } from 'mdast-util-to-string';
import type { Root, Link, Heading, InlineCode, Text, Parent } from 'mdast';
import { HeadingItem } from './types.js';
import { MatcherContext, matchInlineCodeToken, matchTokensInText } from './references.js';
import { normalizePosixPath } from './utils.js';

export interface RenderOptions {
  docPath: string;
  ctx: MatcherContext;
  /** Map of entityKey -> isDangling (for subtle styling of undefined refs). */
  danglingKeys?: Set<string>;
  /** Map of "nodeType:line" -> anchorId for definition jump targets. */
  defAnchors?: Map<string, { anchorId: string; entityKey: string }>;
  /** Precomputed heading slugs for this document. */
  headings?: HeadingItem[];
  /** Set of all indexed doc paths for rewriting relative markdown links. */
  indexedDocs: Set<string>;
}

/**
 * Resolve a relative markdown href against the current docPath.
 */
function resolveRelativeDocLink(
  href: string,
  currentDocPath: string,
  indexedDocs: Set<string>,
): { docPath: string; hash?: string } | null {
  if (!href || /^(?:https?:|mailto:|tel:|file:|#)/i.test(href)) return null;
  const [rawTarget, hash] = href.split('#');
  if (!rawTarget) return null;
  const dir = path.posix.dirname(currentDocPath);
  const joined = normalizePosixPath(
    dir === '.' ? rawTarget : path.posix.normalize(path.posix.join(dir, rawTarget)),
  );
  if (indexedDocs.has(joined)) {
    return { docPath: joined, hash };
  }
  const direct = normalizePosixPath(rawTarget);
  if (indexedDocs.has(direct)) {
    return { docPath: direct, hash };
  }
  return null;
}

function makeRefChipNode(
  displayText: string,
  entityKey: string,
  categoryId: string,
  color: string,
  isCode: boolean,
  isDangling: boolean,
  categoryKind: string,
): Record<string, unknown> {
  const classes = ['refdoc-ref', `refdoc-kind-${categoryKind}`];
  if (isCode) classes.push('refdoc-ref-code');
  if (isDangling) classes.push('refdoc-ref-dangling');

  return {
    type: 'refdocToken',
    data: {
      hName: 'span',
      hProperties: {
        className: classes,
        'data-ref-key': entityKey,
        'data-ref-cat': categoryId,
        style: `--ref-color: ${color}`,
        tabIndex: 0,
        role: 'button',
      },
      hChildren: [{ type: 'text', value: displayText }],
    },
  };
}

function createRemarkRefdocPlugin(getOpts: () => RenderOptions) {
  return function remarkRefdoc() {
    return (tree: Root) => {
      const opts = getOpts();
      let headingIdx = 0;

      // 1. Stamp heading slugs, definition anchors, and rewrite relative links
      visit(tree, (node) => {
        const line = node.position?.start?.line;

        if (node.type === 'heading') {
          const h = node as Heading;
          const headingItem = opts.headings?.[headingIdx++];
          const anchorKey = line ? `heading:${line}` : '';
          const defAnchor = anchorKey ? opts.defAnchors?.get(anchorKey) : undefined;
          const id = defAnchor?.anchorId ?? headingItem?.slug;
          if (id) {
            const data = (h.data ?? (h.data = {})) as Record<string, unknown>;
            const hProps = (data.hProperties ?? (data.hProperties = {})) as Record<string, unknown>;
            hProps.id = id;
            if (defAnchor) {
              hProps['data-refdef'] = defAnchor.entityKey;
            }
          }
          return undefined;
        }

        if (
          line &&
          (node.type === 'tableRow' || node.type === 'listItem' || node.type === 'paragraph')
        ) {
          const defAnchor = opts.defAnchors?.get(`${node.type}:${line}`);
          if (defAnchor) {
            const n = node as unknown as { data?: Record<string, unknown> };
            const data = (n.data ?? (n.data = {})) as Record<string, unknown>;
            const hProps = (data.hProperties ?? (data.hProperties = {})) as Record<string, unknown>;
            hProps.id = defAnchor.anchorId;
            hProps['data-refdef'] = defAnchor.entityKey;
          }
        }

        if (node.type === 'link') {
          const link = node as Link;
          const rel = resolveRelativeDocLink(link.url, opts.docPath, opts.indexedDocs);
          const data = (link.data ?? (link.data = {})) as Record<string, unknown>;
          const hProps = (data.hProperties ?? (data.hProperties = {})) as Record<string, unknown>;
          if (rel) {
            hProps['data-doc-link'] = rel.docPath;
            if (rel.hash) hProps['data-doc-hash'] = rel.hash;
            hProps.className = ['refdoc-doc-link'];
            link.url = rel.hash
              ? `#doc=${encodeURIComponent(rel.docPath)}&anchor=${encodeURIComponent(rel.hash)}`
              : `#doc=${encodeURIComponent(rel.docPath)}`;
          } else if (/^https?:\/\//i.test(link.url)) {
            hProps.target = '_blank';
            hProps.rel = 'noopener noreferrer';
          }
          return SKIP;
        }

        return undefined;
      });

      // 2. Wrap matched IDs inside safe text and inlineCode nodes
      visit(tree, (node, index, parent) => {
        if (
          node.type === 'code' ||
          node.type === 'html' ||
          node.type === 'definition' ||
          node.type === 'link' ||
          node.type === 'linkReference' ||
          node.type === 'image' ||
          node.type === 'imageReference'
        ) {
          return SKIP;
        }

        if (!parent || typeof index !== 'number') return undefined;
        const parentChildren = (parent as Parent).children as unknown[];

        if (node.type === 'inlineCode') {
          const ic = node as InlineCode;
          const matched = matchInlineCodeToken(ic.value, opts.docPath, opts.ctx);
          if (!matched) return undefined;
          const isDangling = opts.danglingKeys?.has(matched.entityKey) ?? false;
          const chip = makeRefChipNode(
            ic.value,
            matched.entityKey,
            matched.category.id,
            matched.category.color,
            true,
            isDangling,
            matched.category.kind,
          );
          parentChildren.splice(index, 1, chip);
          return [SKIP, index + 1];
        }

        if (node.type === 'text') {
          const txt = node as Text;
          const matches = matchTokensInText(txt.value, opts.docPath, opts.ctx);
          if (matches.length === 0) return undefined;

          const replacement: unknown[] = [];
          let cursor = 0;
          for (const m of matches) {
            if (m.start > cursor) {
              replacement.push({ type: 'text', value: txt.value.slice(cursor, m.start) });
            }
            const isDangling = opts.danglingKeys?.has(m.entityKey) ?? false;
            const display =
              m.category.kind === 'wiki' ? m.displayId : m.rawText;
            replacement.push(
              makeRefChipNode(
                display,
                m.entityKey,
                m.category.id,
                m.category.color,
                false,
                isDangling,
                m.category.kind,
              ),
            );
            cursor = m.end;
          }
          if (cursor < txt.value.length) {
            replacement.push({ type: 'text', value: txt.value.slice(cursor) });
          }

          parentChildren.splice(index, 1, ...replacement);
          return [SKIP, index + replacement.length];
        }

        return undefined;
      });
    };
  };
}

let activeRenderOpts: RenderOptions | null = null;

const sharedProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(createRemarkRefdocPlugin(() => activeRenderOpts!))
  .use(remarkRehype, { allowDangerousHtml: false })
  .use(rehypeStringify);

const sharedCompiler = unified()
  .use(createRemarkRefdocPlugin(() => activeRenderOpts!))
  .use(remarkRehype, { allowDangerousHtml: false })
  .use(rehypeStringify);

/**
 * Render an already-parsed mdast AST to interactive HTML without re-parsing markdown.
 * Mutates the passed AST in place (pass a fresh AST or use only once at the end of indexing).
 */
export function renderAstToHtml(ast: Root, opts: RenderOptions): string {
  activeRenderOpts = opts;
  try {
    const transformed = sharedCompiler.runSync(ast);
    return String(sharedCompiler.stringify(transformed as never));
  } finally {
    activeRenderOpts = null;
  }
}

/**
 * Render markdown string to safe interactive HTML with ref tokens wrapped cleanly.
 * Reuses a single compiled unified pipeline for fast corpus indexing.
 */
export function renderMarkdownToHtml(markdown: string, opts: RenderOptions): string {
  activeRenderOpts = opts;
  try {
    return String(sharedProcessor.processSync(markdown));
  } finally {
    activeRenderOpts = null;
  }
}

/**
 * Render an already-parsed AST clone (or re-parse snippet) safely.
 */
export function extractPlainTextFromMarkdown(markdown: string): string {
  const ast = unified().use(remarkParse).use(remarkGfm).parse(markdown);
  return mdastToString(ast).trim();
}
