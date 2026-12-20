const CATEGORY_PALETTE = [
  '#3b82f6', // blue
  '#8b5cf6', // violet
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#f97316', // orange
  '#6366f1', // indigo
  '#14b8a6', // teal
  '#e11d48', // rose
];

export function pickCategoryColor(index: number, kind?: string): string {
  if (kind === 'bracket') return '#8b5cf6';
  if (kind === 'doc') return '#0ea5e9';
  if (kind === 'wiki') return '#14b8a6';
  return CATEGORY_PALETTE[index % CATEGORY_PALETTE.length];
}

/**
 * Natural alphanumeric comparator so F-2 < F-10 and F-32.2 < F-32.10.
 */
export function naturalCompare(a: string, b: string): number {
  const pa = a.split(/(\d+)/);
  const pb = b.split(/(\d+)/);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const sa = pa[i] ?? '';
    const sb = pb[i] ?? '';
    if (sa === sb) continue;
    const na = /^\d+$/.test(sa) ? Number(sa) : NaN;
    const nb = /^\d+$/.test(sb) ? Number(sb) : NaN;
    if (!Number.isNaN(na) && !Number.isNaN(nb)) {
      if (na !== nb) return na - nb;
    }
    const cmp = sa.localeCompare(sb, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
  }
  return a.localeCompare(b);
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[`*_~[\]()]/g, '')
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

export function anchorIdForDef(entityKey: string, index = 0): string {
  const safe = entityKey
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return index === 0 ? `refdef-${safe}` : `refdef-${safe}-${index}`;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizePosixPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Extract a clean single-line snippet around a target line or substring.
 */
export function makeSnippet(lineText: string, maxLen = 180): string {
  const cleaned = lineText
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen - 1).trimEnd() + '…';
}

export function inferParentId(id: string, sep = '.'): string | undefined {
  if (id.startsWith('[') || id.includes('/') || id.endsWith('.md')) return undefined;
  const idx = id.lastIndexOf(sep);
  if (idx <= 0) return undefined;
  return id.slice(0, idx);
}

/**
 * Known technical tokens that look like PREFIX-NUM or XNUM IDs
 * and should be ignored unless structurally defined in the corpus.
 */
export const DEFAULT_NOISE_IDS = new Set([
  'SHA-1',
  'SHA-256',
  'SHA-384',
  'SHA-512',
  'UTF-8',
  'UTF-16',
  'UTF-32',
  'ISO-8601',
  'HTTP-1',
  'HTTP-2',
  'HTTP-3',
  'TLS-1.2',
  'TLS-1.3',
  'ES-2020',
  'ES-2022',
  'ES-2023',
  'AES-128',
  'AES-256',
  'EC-256',
  'RSA-2048',
  'X-509',
  'Base-64',
  'BASE-64',
  'O-1',
  'O-N',
]);

export const DEFAULT_NOISE_PREFIXES = new Set([
  'SHA',
  'UTF',
  'ISO',
  'HTTP',
  'HTTPS',
  'TLS',
  'SSL',
  'AES',
  'RSA',
  'UUID',
  'MIME',
  'POSIX',
  'IEEE',
  'ANSI',
  'ASCII',
  'ECMA',
  'CSS',
  'HTML',
  'JSON',
  'YAML',
  'TOML',
  'XML',
  'SQL',
  'GRPC',
  'REST',
]);
