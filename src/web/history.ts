import type { RefdocIndex } from '../core/types.js';

export type CenterMode = 'doc' | 'matrix' | 'diagnostics' | 'graph';

export interface NavLocation {
  mode: CenterMode;
  docPath: string;
  anchor?: string;
  raw?: boolean;
  focusKey?: string;
  matrixCategoryId?: string;
}

export interface NavHistoryEntry {
  id: number;
  location: NavLocation;
  scrollTop?: number;
  label: string;
}

export interface ParsedHash {
  doc?: string;
  anchor?: string;
  mode?: CenterMode;
  focus?: string;
  cat?: string;
  raw?: boolean;
  pins: string[];
}

export interface BrowserHistoryState {
  refdocSessionId: string;
  refdocNavId: number;
  location: NavLocation;
}

const VALID_MODES: ReadonlySet<string> = new Set(['doc', 'matrix', 'diagnostics', 'graph']);

export function parseHash(hash: string): ParsedHash {
  const rawHash = hash.replace(/^#/, '');
  if (!rawHash) return { pins: [] };
  const params = new URLSearchParams(rawHash);
  const mode = params.get('mode');
  const rawPins = params.getAll('pin').flatMap((v) => v.split(','));
  const pins = rawPins.map((s) => s.trim()).filter(Boolean);
  const rawFlag = params.get('raw');
  return {
    doc: params.get('doc') ?? undefined,
    anchor: params.get('anchor') ?? undefined,
    mode: mode && VALID_MODES.has(mode) ? (mode as CenterMode) : undefined,
    focus: params.get('focus') ?? undefined,
    cat: params.get('cat') ?? undefined,
    raw: rawFlag === '1' || rawFlag === 'true' ? true : undefined,
    pins,
  };
}

export function serializeLocationHash(loc: NavLocation): string {
  const params = new URLSearchParams();
  if (loc.mode !== 'doc') params.set('mode', loc.mode);
  if (loc.docPath) params.set('doc', loc.docPath);
  if (loc.mode === 'doc' && loc.anchor && loc.anchor !== 'top') {
    params.set('anchor', loc.anchor);
  }
  if (loc.mode === 'doc' && loc.raw) {
    params.set('raw', '1');
  }
  if (loc.mode === 'graph' && loc.focusKey) {
    params.set('focus', loc.focusKey);
  }
  if (loc.mode === 'matrix' && loc.matrixCategoryId && loc.matrixCategoryId !== 'all') {
    params.set('cat', loc.matrixCategoryId);
  }
  const qs = params.toString();
  return qs ? `#${qs}` : '#';
}

export function isSameLocation(a: NavLocation, b: NavLocation): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode === 'doc') {
    return (
      a.docPath === b.docPath &&
      (a.anchor && a.anchor !== 'top' ? a.anchor : '') ===
        (b.anchor && b.anchor !== 'top' ? b.anchor : '') &&
      Boolean(a.raw) === Boolean(b.raw)
    );
  }
  if (a.mode === 'graph') {
    return (a.focusKey ?? '') === (b.focusKey ?? '');
  }
  if (a.mode === 'matrix') {
    return (a.matrixCategoryId ?? 'all') === (b.matrixCategoryId ?? 'all');
  }
  return true;
}

export function formatLocationLabel(loc: NavLocation, index: RefdocIndex): string {
  if (loc.mode === 'doc') {
    const docName = loc.docPath || 'Reader';
    return loc.raw ? `${docName} (Raw)` : docName;
  }
  if (loc.mode === 'graph') {
    if (loc.focusKey) {
      const ent = index.entities[loc.focusKey];
      return `Graph: ${ent?.displayId ?? loc.focusKey}`;
    }
    return 'Graph';
  }
  if (loc.mode === 'matrix') {
    if (loc.matrixCategoryId && loc.matrixCategoryId !== 'all') {
      const cat = index.categories.find((c) => c.id === loc.matrixCategoryId);
      return `Categories: ${cat?.label ?? loc.matrixCategoryId}`;
    }
    return 'Categories';
  }
  return 'Diagnostics';
}

export function formatDocumentTitle(loc: NavLocation, index: RefdocIndex): string {
  const label = formatLocationLabel(loc, index);
  return `${label} — ${index.title} — refdoc`;
}

export function isBrowserHistoryState(state: unknown): state is BrowserHistoryState {
  if (!state || typeof state !== 'object') return false;
  const s = state as Record<string, unknown>;
  return (
    typeof s.refdocSessionId === 'string' &&
    typeof s.refdocNavId === 'number' &&
    Boolean(s.location) &&
    typeof s.location === 'object'
  );
}
