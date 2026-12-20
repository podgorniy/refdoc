import { ActiveCategory } from './autodetect.js';
import { ResolvedRefdocConfig } from './types.js';

export interface TokenMatch {
  start: number;
  end: number;
  rawText: string;
  entityKey: string;
  displayId: string;
  category: ActiveCategory;
}

export interface MatcherContext {
  categories: ActiveCategory[];
  config: ResolvedRefdocConfig;
  /** Set of local entity keys that actually have a definition (`docPath::rawId`). */
  definedLocalKeys: Set<string>;
  /** Optional map of docPath -> Set of local category IDs defined in that doc (fast skip). */
  localCategoriesByDoc?: Map<string, Set<string>>;
}

/**
 * Find all non-overlapping reference matches inside a plain text string.
 */
export function matchTokensInText(
  text: string,
  docPath: string,
  ctx: MatcherContext,
): TokenMatch[] {
  if (!text) return [];
  const rawMatches: (TokenMatch & { priority: number })[] = [];
  const localCatsForDoc = ctx.localCategoriesByDoc?.get(docPath);

  for (let p = 0; p < ctx.categories.length; p++) {
    const cat = ctx.categories[p];
    if (cat.scope === 'local' && ctx.localCategoriesByDoc && !localCatsForDoc?.has(cat.id)) {
      continue;
    }
    // Quick cheap pre-checks before running heavier regexes
    if (cat.kind === 'bracket' && !text.includes('[')) continue;
    if (cat.kind === 'wiki' && !text.includes('[[')) continue;
    if (cat.kind === 'doc' && !text.includes('.md')) continue;

    const re = cat.textRegex;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const rawText = m[1] ?? m[0];
      const start = m.index + (m[0].indexOf(rawText) >= 0 ? m[0].indexOf(rawText) : 0);
      const end = start + rawText.length;

      const resolved = resolveMatch(rawText, cat, docPath, ctx);
      if (!resolved) continue;

      rawMatches.push({
        start,
        end,
        rawText,
        entityKey: resolved.entityKey,
        displayId: resolved.displayId,
        category: cat,
        priority: p,
      });
    }
  }

  if (rawMatches.length <= 1) {
    return rawMatches.map(({ priority: _p, ...rest }) => rest);
  }

  // Sort by start asc, then longest span desc, then category priority asc
  rawMatches.sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.priority - b.priority,
  );

  const selected: TokenMatch[] = [];
  let lastEnd = -1;
  for (const item of rawMatches) {
    if (item.start < lastEnd) continue;
    selected.push({
      start: item.start,
      end: item.end,
      rawText: item.rawText,
      entityKey: item.entityKey,
      displayId: item.displayId,
      category: item.category,
    });
    lastEnd = item.end;
  }

  return selected;
}

/**
 * Check if an inlineCode node's full trimmed value represents a referenceable ID or doc path.
 */
export function matchInlineCodeToken(
  codeValue: string,
  docPath: string,
  ctx: MatcherContext,
): { entityKey: string; displayId: string; category: ActiveCategory; rawText: string } | null {
  const trimmed = codeValue.trim();
  if (!trimmed || trimmed.length > 160) return null;

  for (const cat of ctx.categories) {
    if (!cat.inlineCodeRegex) continue;
    const m = cat.inlineCodeRegex.exec(trimmed);
    if (!m) continue;
    const rawText = m[1] ?? m[0];
    const resolved = resolveMatch(rawText, cat, docPath, ctx);
    if (resolved) {
      return {
        entityKey: resolved.entityKey,
        displayId: resolved.displayId,
        category: cat,
        rawText: trimmed,
      };
    }
  }
  return null;
}

function resolveMatch(
  rawText: string,
  cat: ActiveCategory,
  docPath: string,
  ctx: MatcherContext,
): { entityKey: string; displayId: string } | null {
  if (ctx.config.excludeIds.has(rawText)) return null;

  if (cat.kind === 'doc') {
    const canonical = cat.aliasMap?.get(rawText);
    if (!canonical) return null;
    return { entityKey: canonical, displayId: canonical };
  }

  if (cat.kind === 'wiki') {
    const inner = rawText.replace(/^\[\[|\]\]$/g, '').split('|')[0].trim();
    const key = `[[${inner}]]`;
    return { entityKey: key, displayId: inner };
  }

  if (cat.knownIds && !cat.knownIds.has(rawText)) {
    return null;
  }

  if (cat.scope === 'local') {
    const localKey = `${docPath}::${rawText}`;
    if (!ctx.definedLocalKeys.has(localKey)) {
      return null;
    }
    return { entityKey: localKey, displayId: rawText };
  }

  return { entityKey: rawText, displayId: rawText };
}
