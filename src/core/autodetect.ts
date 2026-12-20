import { visit, SKIP } from 'unist-util-visit';
import type { InlineCode, Text } from 'mdast';
import {
  CategoryKind,
  CategoryScope,
  CustomCategoryConfig,
  ResolvedRefdocConfig,
} from './types.js';
import { CandidateDefinition, ParsedDoc } from './definitions.js';
import {
  DEFAULT_NOISE_PREFIXES,
  escapeRegex,
  pickCategoryColor,
} from './utils.js';

export interface ActiveCategory {
  id: string;
  label: string;
  kind: CategoryKind;
  scope: CategoryScope;
  color: string;
  autodetected: boolean;
  /** Regex matching tokens inside plain text nodes (must use /g flag when scanning). */
  textRegex: RegExp;
  /** Optional regex matching exact inlineCode values. */
  inlineCodeRegex?: RegExp;
  patternSource: string;
  matchInCodeBlocks: boolean;
  parentSeparator: string;
  /** For bracketed/wiki/doc categories: restrict matching to known canonical IDs if set. */
  knownIds?: Set<string>;
  /** For doc paths: map alias (e.g. "kernel.md") -> canonical docPath ("docs/cases/kernel.md"). */
  aliasMap?: Map<string, string>;
}

export interface AutodetectResult {
  categories: ActiveCategory[];
  /** Lookup from canonical ID -> category id (for global categories). */
  resolveCategoryForId(rawId: string, docPath?: string): ActiveCategory | undefined;
}

const DASHED_SCAN_RE = /\b([A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*)\b/g;
const COMPACT_SCAN_RE = /\b([A-Z]\d+(?:\.\d+)*)\b/g;
const BRACKET_INLINE_RE = /^\[([a-zA-Z][a-zA-Z0-9 _-]{1,40})\]$/;
const WIKI_SCAN_RE = /\[\[([^\[\]|#]+)(?:\|[^\[\]]+)?\]\]/g;

function inferFriendlyLabel(prefix: string, hints: string[], fallbackSuffix: string): string {
  // Count recurring meaningful hint words from table headers / headings
  const counts = new Map<string, number>();
  for (const h of hints) {
    const clean = h
      .replace(/[`*_#]/g, '')
      .replace(/\([^)]*\)/g, '')
      .trim();
    if (!clean || clean.length > 42 || clean.includes('/')) continue;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (top && !/^(id|case|term|concept|review|blocking|notes?)$/i.test(top)) {
    return `${prefix}${fallbackSuffix} · ${top}`;
  }
  return `${prefix}${fallbackSuffix}`;
}

/**
 * Walk safe text & inlineCode nodes of a parsed doc (skipping links, code blocks, definitions, html).
 */
export function walkSafeTextAndCode(
  doc: ParsedDoc,
  onText: (value: string) => void,
  onInlineCode: (value: string) => void,
): void {
  visit(doc.ast, (node) => {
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
    if (node.type === 'text') {
      onText((node as Text).value);
    } else if (node.type === 'inlineCode') {
      onInlineCode((node as InlineCode).value);
    }
    return undefined;
  });
}

export function autodetectCategories(
  parsedDocs: ParsedDoc[],
  config: ResolvedRefdocConfig,
): AutodetectResult {
  const active: ActiveCategory[] = [];
  let colorIdx = 0;

  // 1. Custom categories (highest priority)
  for (const custom of config.categories) {
    const flags = (custom.flags ?? '').replace(/g/g, '');
    active.push({
      id: custom.id,
      label: custom.label,
      kind: 'custom',
      scope: custom.scope ?? 'global',
      color: custom.color ?? pickCategoryColor(colorIdx++),
      autodetected: false,
      textRegex: new RegExp(`(${custom.pattern})`, flags + 'g'),
      inlineCodeRegex: new RegExp(`^(${custom.pattern})$`, flags),
      patternSource: custom.pattern,
      matchInCodeBlocks: custom.matchInCodeBlocks ?? false,
      parentSeparator: custom.parentSeparator ?? '.',
    });
  }

  // Gather structural candidate definitions by family
  const dashedDefByPrefix = new Map<string, CandidateDefinition[]>();
  const compactDefByPrefix = new Map<string, CandidateDefinition[]>();
  const bracketDefs: CandidateDefinition[] = [];
  const wikiDefs: CandidateDefinition[] = [];

  for (const doc of parsedDocs) {
    for (const def of doc.candidateDefs) {
      if (config.excludeIds.has(def.rawId)) continue;
      if (def.familyHint === 'dashed') {
        const prefix = def.rawId.split('-')[0];
        if (DEFAULT_NOISE_PREFIXES.has(prefix)) continue;
        const arr = dashedDefByPrefix.get(prefix) ?? [];
        arr.push(def);
        dashedDefByPrefix.set(prefix, arr);
      } else if (def.familyHint === 'compact') {
        const prefix = def.rawId[0];
        const arr = compactDefByPrefix.get(prefix) ?? [];
        arr.push(def);
        compactDefByPrefix.set(prefix, arr);
      } else if (def.familyHint === 'bracket') {
        bracketDefs.push(def);
      } else if (def.familyHint === 'wiki') {
        wikiDefs.push(def);
      }
    }
  }

  // Gather corpus-wide token frequencies from safe AST nodes
  const dashedMentions = new Map<string, { ids: Set<string>; docs: Set<string> }>();
  const bracketInlineCounts = new Map<string, { count: number; docs: Set<string> }>();
  const wikiMentions = new Set<string>();

  for (const doc of parsedDocs) {
    const scanText = (val: string) => {
      for (const m of val.matchAll(DASHED_SCAN_RE)) {
        const id = m[1];
        if (config.excludeIds.has(id)) continue;
        const prefix = id.split('-')[0];
        if (DEFAULT_NOISE_PREFIXES.has(prefix)) continue;
        let rec = dashedMentions.get(prefix);
        if (!rec) {
          rec = { ids: new Set(), docs: new Set() };
          dashedMentions.set(prefix, rec);
        }
        rec.ids.add(id);
        rec.docs.add(doc.file.relPath);
      }
      for (const m of val.matchAll(WIKI_SCAN_RE)) {
        wikiMentions.add(`[[${m[1].trim()}]]`);
      }
    };

    const scanCode = (val: string) => {
      const trimmed = val.trim();
      if (BRACKET_INLINE_RE.test(trimmed)) {
        let rec = bracketInlineCounts.get(trimmed);
        if (!rec) {
          rec = { count: 0, docs: new Set() };
          bracketInlineCounts.set(trimmed, rec);
        }
        rec.count++;
        rec.docs.add(doc.file.relPath);
      }
      // Also catch backticked dashed IDs like `F-42.7`
      if (/^[A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*$/.test(trimmed)) {
        scanText(trimmed);
      }
    };

    walkSafeTextAndCode(doc, scanText, scanCode);
  }

  // 2. Autodetect Bracketed Glossary Concepts (`[model]`, `[entry]`, ...)
  if (config.autodetect.bracketed) {
    const knownBrackets = new Set<string>();
    const strongBracketDefs = bracketDefs.filter((d) => d.kind === 'table' || d.kind === 'heading');
    // Prefer table/heading bracket definitions (e.g. model.md, glossary.md) so review tags like **[blocking]** don't leak in
    for (const d of strongBracketDefs.length >= 2 ? strongBracketDefs : bracketDefs) {
      knownBrackets.add(d.rawId);
    }
    // Also include frequently repeated backticked `[term]` across >= 3 distinct docs
    for (const [term, stats] of bracketInlineCounts) {
      if (stats.docs.size >= 3 && stats.count >= 4) {
        knownBrackets.add(term);
      }
    }
    if (knownBrackets.size >= 2) {
      const patternSource = '\\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\\]';
      // In plain text, avoid matching if immediately followed by (, [, or :
      const textRegex = new RegExp(`(\\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\\])(?!\\s*[(\\[\\:])`, 'g');
      active.push({
        id: 'bracket',
        label: '[concepts]',
        kind: 'bracket',
        scope: 'global',
        color: pickCategoryColor(colorIdx++, 'bracket'),
        autodetected: true,
        textRegex,
        inlineCodeRegex: /^(\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\])$/,
        patternSource,
        matchInCodeBlocks: false,
        parentSeparator: '.',
        knownIds: knownBrackets,
      });
    }
  }

  // 3. Autodetect Dashed ID families (F-01, F-32.9, S-05, ADR-001, ...)
  if (config.autodetect.dashed) {
    const candidatePrefixes = new Set<string>([
      ...dashedDefByPrefix.keys(),
      ...dashedMentions.keys(),
    ]);

    const sortedPrefixes = [...candidatePrefixes].sort((a, b) => {
      const ca = (dashedDefByPrefix.get(a)?.length ?? 0) * 10 + (dashedMentions.get(a)?.ids.size ?? 0);
      const cb = (dashedDefByPrefix.get(b)?.length ?? 0) * 10 + (dashedMentions.get(b)?.ids.size ?? 0);
      return cb - ca || a.localeCompare(b);
    });

    for (const prefix of sortedPrefixes) {
      const defs = dashedDefByPrefix.get(prefix) ?? [];
      const mentions = dashedMentions.get(prefix);
      const hasDefs = defs.length >= 1;
      const hasCrossDocSpread = (mentions?.ids.size ?? 0) >= 3 && (mentions?.docs.size ?? 0) >= 3;
      if (!hasDefs && !hasCrossDocSpread) continue;

      const scope = classifyScope(defs, 'dashed');
      if (scope === 'local' && !config.autodetect.localIds) continue;

      const patternSource = `\\b${escapeRegex(prefix)}-\\d+(?:\\.\\d+)*\\b`;
      const nonDatedDefs = defs.filter((d) => !/\d{4}-\d{2}-\d{2}/.test(d.docPath));
      const hints = (nonDatedDefs.length > 0 ? nonDatedDefs : defs)
        .map((d) => d.contextLabelHint)
        .filter((x): x is string => Boolean(x));

      active.push({
        id: `dashed-${prefix.toLowerCase()}`,
        label:
          scope === 'local'
            ? `${prefix}-* (local)`
            : inferFriendlyLabel(prefix, hints, '-*'),
        kind: 'dashed',
        scope,
        color: pickCategoryColor(colorIdx++),
        autodetected: true,
        textRegex: new RegExp(`(${patternSource})`, 'g'),
        inlineCodeRegex: new RegExp(`^(${escapeRegex(prefix)}-\\d+(?:\\.\\d+)*)$`),
        patternSource,
        matchInCodeBlocks: false,
        parentSeparator: '.',
      });
    }
  }

  // 4. Autodetect Compact Alphanumeric ID families (M1, M2.2, B1, R1, ...)
  if (config.autodetect.compact) {
    const sortedCompact = [...compactDefByPrefix.entries()].sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
    );

    for (const [prefix, defs] of sortedCompact) {
      // Strict evidence gate: require >= 2 definitions OR >= 1 high-confidence table/heading def
      const strongDefs = defs.filter((d) => d.kind === 'table' || d.kind === 'heading');
      if (strongDefs.length === 0 && defs.length < 2) continue;

      const scope = classifyScope(defs, 'compact');
      if (scope === 'local' && !config.autodetect.localIds) continue;

      // For global compact families (like M0, M1, M2, M2.2, M3, M4), require at least one table/heading def
      const uniqueIds = new Set(defs.map((d) => d.rawId));
      const uniqueDocs = new Set(defs.map((d) => d.docPath));
      if (scope === 'global' && uniqueIds.size < 2 && uniqueDocs.size < 2) {
        if (strongDefs.length < 2) continue;
      }

      const patternSource = `\\b${escapeRegex(prefix)}\\d+(?:\\.\\d+)*\\b`;
      const nonDatedDefs = defs.filter((d) => !/\d{4}-\d{2}-\d{2}/.test(d.docPath));
      const hints = (nonDatedDefs.length > 0 ? nonDatedDefs : defs)
        .map((d) => d.contextLabelHint)
        .filter((x): x is string => Boolean(x));

      active.push({
        id: `compact-${prefix.toLowerCase()}`,
        label:
          scope === 'local'
            ? `${prefix}* (local)`
            : inferFriendlyLabel(prefix, hints, '*'),
        kind: 'compact',
        scope,
        color: pickCategoryColor(colorIdx++),
        autodetected: true,
        textRegex: new RegExp(`(${patternSource})`, 'g'),
        inlineCodeRegex: new RegExp(`^(${escapeRegex(prefix)}\\d+(?:\\.\\d+)*)$`),
        patternSource,
        matchInCodeBlocks: false,
        parentSeparator: '.',
      });
    }
  }

  // 5. Autodetect Wiki-links ([[Term]])
  if (config.autodetect.wikilinks && (wikiDefs.length > 0 || wikiMentions.size >= 1)) {
    active.push({
      id: 'wiki',
      label: '[[wiki links]]',
      kind: 'wiki',
      scope: 'global',
      color: pickCategoryColor(colorIdx++, 'wiki'),
      autodetected: true,
      textRegex: /(\[\[[^\[\]|#]+(?:\|[^\[\]]+)?\]\])/g,
      patternSource: '\\[\\[[^\\[\\]|#]+(?:\\|[^\\[\\]]+)?\\]\\]',
      matchInCodeBlocks: false,
      parentSeparator: '.',
    });
  }

  // 6. Document Path References (`docs/model.md`, `kernel.md`, etc.)
  if (config.autodetect.docPaths && parsedDocs.length > 0) {
    const docPaths = new Set<string>();
    const basenameToPaths = new Map<string, string[]>();

    for (const doc of parsedDocs) {
      docPaths.add(doc.file.relPath);
      const base = doc.file.relPath.split('/').pop() ?? doc.file.relPath;
      const list = basenameToPaths.get(base) ?? [];
      list.push(doc.file.relPath);
      basenameToPaths.set(base, list);
    }

    const aliasMap = new Map<string, string>();
    const matchStrings: string[] = [];
    for (const p of docPaths) {
      aliasMap.set(p, p);
      matchStrings.push(p);
    }
    // Add unambiguous basenames (like `kernel.md`, `features.md`) so `kernel.md` resolves to `docs/cases/kernel.md`
    for (const [base, paths] of basenameToPaths) {
      if (paths.length === 1 && !aliasMap.has(base) && base.toLowerCase() !== 'readme.md') {
        aliasMap.set(base, paths[0]);
        matchStrings.push(base);
      }
    }

    // Sort longest first so `docs/cases/kernel.md` matches before `kernel.md`
    matchStrings.sort((a, b) => b.length - a.length);
    const alternation = matchStrings.map(escapeRegex).join('|');
    const textRegex = new RegExp(`(?<![A-Za-z0-9_./-])(${alternation})(?![A-Za-z0-9_./-])`, 'g');
    const inlineCodeRegex = new RegExp(`^(${alternation})$`);

    active.push({
      id: 'docs',
      label: 'Documents',
      kind: 'doc',
      scope: 'global',
      color: pickCategoryColor(colorIdx++, 'doc'),
      autodetected: true,
      textRegex,
      inlineCodeRegex,
      patternSource: '<indexed *.md paths>',
      matchInCodeBlocks: false,
      parentSeparator: '/',
      knownIds: docPaths,
      aliasMap,
    });
  }

  return {
    categories: active,
    resolveCategoryForId(rawId: string): ActiveCategory | undefined {
      for (const cat of active) {
        if (cat.kind === 'doc') {
          if (cat.aliasMap?.has(rawId)) return cat;
          continue;
        }
        if (cat.knownIds) {
          if (cat.knownIds.has(rawId)) return cat;
          continue;
        }
        if (cat.inlineCodeRegex && cat.inlineCodeRegex.test(rawId)) {
          return cat;
        }
        cat.textRegex.lastIndex = 0;
        const m = cat.textRegex.exec(rawId);
        if (m && m[0] === rawId) return cat;
      }
      return undefined;
    },
  };
}

/**
 * Determine whether a prefix family is global (consistent corpus-wide meaning like F-01, M2)
 * or document-local (same ID like B1, R1, S1 independently redefined in many separate files).
 */
function classifyScope(defs: CandidateDefinition[], kind: 'dashed' | 'compact'): CategoryScope {
  if (defs.length === 0) return 'global';

  // If this prefix has canonical non-dated table/heading definitions (e.g. docs/features.md,
  // docs/cases/*.md, docs/architecture.md), it's a corpus-wide global taxonomy!
  const canonicalNonDated = defs.filter(
    (d) =>
      !/\d{4}-\d{2}-\d{2}/.test(d.docPath) &&
      (d.kind === 'table' || d.kind === 'heading'),
  );
  if (canonicalNonDated.length >= 2) {
    // Verify canonical non-dated definitions aren't predominantly colliding 3+ times on the same ID
    const canonicalById = new Map<string, Set<string>>();
    for (const d of canonicalNonDated) {
      const s = canonicalById.get(d.rawId) ?? new Set<string>();
      s.add(d.docPath);
      canonicalById.set(d.rawId, s);
    }
    let colliding3Plus = 0;
    for (const s of canonicalById.values()) {
      if (s.size >= 3) colliding3Plus++;
    }
    if (colliding3Plus / canonicalById.size < 0.25) {
      return 'global';
    }
  }

  // Map each ID -> distinct files defining it
  const idToDocs = new Map<string, Set<string>>();
  const allDocs = new Set<string>();
  let datedFilesCount = 0;

  for (const d of defs) {
    allDocs.add(d.docPath);
    let set = idToDocs.get(d.rawId);
    if (!set) {
      set = new Set();
      idToDocs.set(d.rawId, set);
    }
    set.add(d.docPath);
  }
  for (const docPath of allDocs) {
    if (/\d{4}-\d{2}-\d{2}/.test(docPath)) datedFilesCount++;
  }

  let multiDocIds = 0;
  let maxDocsForOneId = 0;
  for (const docs of idToDocs.values()) {
    if (docs.size >= 2) multiDocIds++;
    if (docs.size > maxDocsForOneId) maxDocsForOneId = docs.size;
  }

  const mostlyDated = allDocs.size > 0 && datedFilesCount / allDocs.size >= 0.7;

  // Compact IDs (B1, R1, F1, L1, K1, S1, J1, P1) whose definitions exist ONLY in dated
  // review/decision files (zero canonical non-dated definitions) are document-local!
  if (kind === 'compact' && canonicalNonDated.length === 0 && mostlyDated) {
    return 'local';
  }

  // Same ID redefined independently across 3+ distinct files (with no canonical anchor) -> local
  if (maxDocsForOneId >= 3 && (mostlyDated || multiDocIds / idToDocs.size >= 0.35)) {
    return 'local';
  }

  // Dashed prefix only defined inside dated files with collisions (e.g. S3-1 across review notes)
  if (kind === 'dashed' && canonicalNonDated.length === 0 && mostlyDated && multiDocIds >= 2) {
    return 'local';
  }

  return 'global';
}
