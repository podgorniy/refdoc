import type { EntityRecord, RefdocIndex } from './types.js';

export type ViewMode = 'doc' | 'matrix' | 'diagnostics' | 'graph';

export interface NavigationRequest {
  doc?: string;
  ids?: string[];
  view?: string;
}

export interface NavigationTarget {
  mode: ViewMode;
  docPath?: string;
  anchorId?: string;
  pinKeys: string[];
  focusKey?: string;
  warnings: string[];
}

export function normalizeViewMode(view?: string): ViewMode | undefined {
  if (!view) return undefined;
  const v = view.trim().toLowerCase();
  if (v === 'reader' || v === 'doc' || v === 'docs') return 'doc';
  if (v === 'categories' || v === 'category' || v === 'matrix') return 'matrix';
  if (v === 'graph' || v === 'ego') return 'graph';
  if (v === 'diagnostics' || v === 'diag' || v === 'health') return 'diagnostics';
  throw new Error(
    `Invalid --view value "${view}". Expected one of: reader, categories, graph, diagnostics.`,
  );
}

export function resolveDocPath(index: RefdocIndex, query: string): string | undefined {
  const clean = query.replace(/\\/g, '/').replace(/^\.\//, '').trim();
  if (!clean) return undefined;

  // 1. Exact match
  if (index.docs[clean]) return clean;

  const low = clean.toLowerCase();
  // 2. Case-insensitive exact match
  const exactCi = index.docOrder.find((p) => p.toLowerCase() === low);
  if (exactCi) return exactCi;

  // 3. Suffix path match (e.g. "cases/agents.md" -> "docs/cases/agents.md")
  const suffixMatches = index.docOrder.filter(
    (p) => p.toLowerCase().endsWith('/' + low) || p.toLowerCase() === low,
  );
  if (suffixMatches.length === 1) return suffixMatches[0];

  // 4. Basename match (with or without .md)
  const withMd = low.endsWith('.md') ? low : `${low}.md`;
  const baseMatches = index.docOrder.filter((p) => {
    const base = p.split('/').pop()?.toLowerCase() ?? '';
    return base === low || base === withMd;
  });
  if (baseMatches.length === 1) return baseMatches[0];

  return suffixMatches[0] ?? baseMatches[0];
}

export function resolveEntity(index: RefdocIndex, query: string): EntityRecord | undefined {
  const clean = query.trim();
  if (!clean) return undefined;

  // 1. Exact entity key (e.g. "F-32.9", "[model]", "M3")
  if (index.entities[clean]) return index.entities[clean];

  // 2. Bracketed fallback (e.g. "model" -> "[model]")
  if (!clean.startsWith('[') && index.entities[`[${clean}]`]) {
    return index.entities[`[${clean}]`];
  }

  // 3. Case-insensitive match on global entities first
  const low = clean.toLowerCase();
  const bracketLow = `[${low}]`;
  const allEnts = Object.values(index.entities);
  const globalMatch = allEnts.find(
    (e) =>
      e.scope === 'global' &&
      (e.key.toLowerCase() === low ||
        e.displayId.toLowerCase() === low ||
        e.displayId.toLowerCase() === bracketLow),
  );
  if (globalMatch) return globalMatch;

  // 4. Local entity match by displayId
  const localMatch = allEnts.find(
    (e) => e.scope === 'local' && e.displayId.toLowerCase() === low,
  );
  return localMatch;
}

export function resolveNavigationTarget(
  index: RefdocIndex,
  req: NavigationRequest,
): NavigationTarget {
  const warnings: string[] = [];
  const requestedMode = normalizeViewMode(req.view);

  const pinKeys: string[] = [];
  const resolvedEntities: EntityRecord[] = [];

  for (const rawId of req.ids ?? []) {
    const ent = resolveEntity(index, rawId);
    if (ent) {
      if (!pinKeys.includes(ent.key)) {
        pinKeys.push(ent.key);
        resolvedEntities.push(ent);
      }
    } else {
      warnings.push(`ID not found in index: "${rawId}"`);
    }
  }

  let docPath: string | undefined;
  let anchorId: string | undefined;

  if (req.doc) {
    const matchedDoc = resolveDocPath(index, req.doc);
    if (matchedDoc) {
      docPath = matchedDoc;
    } else {
      warnings.push(`Document not found in index: "${req.doc}"`);
    }
  }

  const primaryEntity = resolvedEntities[0];

  // If no explicit --doc was provided, jump reader to the primary ID's definition (or first reference)
  if (!docPath && primaryEntity) {
    const primaryDef = primaryEntity.definitions[0];
    if (primaryDef) {
      docPath = primaryDef.docPath;
      anchorId = primaryDef.anchorId;
    } else if (primaryEntity.references[0]) {
      docPath = primaryEntity.references[0].docPath;
    }
  } else if (docPath && primaryEntity) {
    // If both --doc and --id were provided and the ID has a definition in that doc, anchor to it
    const defInDoc = primaryEntity.definitions.find((d) => d.docPath === docPath);
    if (defInDoc) anchorId = defInDoc.anchorId;
  }

  const mode: ViewMode = requestedMode ?? 'doc';
  const focusKey = mode === 'graph' ? primaryEntity?.key : undefined;

  return {
    mode,
    docPath,
    anchorId,
    pinKeys,
    focusKey,
    warnings,
  };
}

export function buildNavigationHash(target: NavigationTarget): string {
  const params = new URLSearchParams();
  if (target.mode && target.mode !== 'doc') params.set('mode', target.mode);
  if (target.docPath) params.set('doc', target.docPath);
  if (target.anchorId) params.set('anchor', target.anchorId);
  if (target.focusKey) params.set('focus', target.focusKey);
  if (target.pinKeys.length > 0) params.set('pin', target.pinKeys.join(','));
  const qs = params.toString();
  return qs ? `#${qs}` : '';
}
