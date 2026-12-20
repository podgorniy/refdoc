import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { RefdocIndex } from '../../core/types.js';

interface CommandPaletteProps {
  index: RefdocIndex;
  open: boolean;
  onClose(): void;
  onSelectDoc(docPath: string, anchorId?: string): void;
  onInspectEntity(entityKey: string, opts?: { pin?: boolean }): void;
}

interface SearchHit {
  kind: 'entity' | 'doc' | 'heading';
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  color: string;
  score: number;
  docPath?: string;
  anchorId?: string;
  entityKey?: string;
}

export function CommandPalette({
  index,
  open,
  onClose,
  onSelectDoc,
  onInspectEntity,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const catMap = useMemo(() => {
    const m = new Map<string, { label: string; color: string }>();
    for (const c of index.categories) m.set(c.id, { label: c.label, color: c.color });
    return m;
  }, [index.categories]);

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: SearchHit[] = [];

    // 1. Entities (global first, local only when query matches)
    for (const ent of Object.values(index.entities)) {
      if (ent.categoryId === 'docs') continue;
      if (ent.scope === 'local' && !q) continue;
      const cat = catMap.get(ent.categoryId);
      const def = ent.definitions[0];
      const idLow = ent.displayId.toLowerCase();
      const titleLow = (def?.title ?? '').toLowerCase();
      const excerptLow = (def?.excerptMd ?? '').toLowerCase();

      let score = 0;
      if (!q) {
        score = ent.references.length;
      } else if (idLow === q) {
        score = 1000;
      } else if (idLow.startsWith(q)) {
        score = 600 + ent.references.length;
      } else if (idLow.includes(q)) {
        score = 400 + ent.references.length;
      } else if (titleLow.includes(q)) {
        score = 260 + ent.references.length;
      } else if (excerptLow.includes(q)) {
        score = 120 + Math.min(50, ent.references.length);
      } else {
        continue;
      }

      out.push({
        kind: 'entity',
        id: `ent:${ent.key}`,
        title: `${ent.displayId}${def?.title ? ' — ' + def.title : ''}`,
        subtitle: def
          ? `${def.docPath}:${def.line} · ${ent.references.length} refs`
          : `Undefined · ${ent.references.length} refs`,
        badge: cat?.label ?? ent.categoryId,
        color: cat?.color ?? '#3b82f6',
        score,
        entityKey: ent.key,
        docPath: def?.docPath,
        anchorId: def?.anchorId,
      });
    }

    // 2. Documents
    for (const docPath of index.docOrder) {
      const doc = index.docs[docPath];
      const pathLow = docPath.toLowerCase();
      const titleLow = doc.title.toLowerCase();
      let score = 0;
      if (!q) {
        score = doc.definedKeys.length * 2 + doc.backlinks.length;
      } else if (pathLow.includes(q)) {
        score = 320;
      } else if (titleLow.includes(q)) {
        score = 280;
      } else {
        continue;
      }

      out.push({
        kind: 'doc',
        id: `doc:${docPath}`,
        title: doc.title,
        subtitle: docPath,
        badge: 'Document',
        color: '#0ea5e9',
        score,
        docPath,
      });
    }

    // 3. Headings (only when searching)
    if (q.length >= 2) {
      for (const docPath of index.docOrder) {
        const doc = index.docs[docPath];
        for (const h of doc.headings) {
          if (h.text.toLowerCase().includes(q)) {
            out.push({
              kind: 'heading',
              id: `h:${docPath}:${h.slug}:${h.line}`,
              title: h.text,
              subtitle: `${docPath} · H${h.depth}`,
              badge: 'Section',
              color: '#64748b',
              score: 180,
              docPath,
              anchorId: h.slug,
            });
          }
        }
      }
    }

    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 40);
  }, [index, query, catMap]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const executeHit = (hit: SearchHit, pinOnly = false) => {
    if (hit.kind === 'entity' && hit.entityKey) {
      if (pinOnly || !hit.docPath) {
        onInspectEntity(hit.entityKey, { pin: true });
      } else {
        onInspectEntity(hit.entityKey, { pin: false });
        onSelectDoc(hit.docPath, hit.anchorId);
      }
    } else if (hit.docPath) {
      onSelectDoc(hit.docPath, hit.anchorId);
    }
    onClose();
  };

  const handleKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      onClose();
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setActiveIdx((i) => Math.min(hits.length - 1, i + 1));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (ev.key === 'Enter' && hits[activeIdx]) {
      ev.preventDefault();
      executeHit(hits[activeIdx], ev.shiftKey);
    }
  };

  return (
    <div
      class="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="palette-box" onKeyDown={handleKeyDown}>
        <div class="palette-input-wrap">
          <span style={{ color: 'var(--text-faint)' }}>⌘</span>
          <input
            ref={inputRef}
            type="text"
            placeholder="Search IDs, concepts, documents, or headings..."
            value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
          <span class="kbd">ESC</span>
        </div>

        <div class="palette-results">
          {hits.length === 0 ? (
            <div class="empty-state">No matches for "{query}"</div>
          ) : (
            hits.map((hit, idx) => (
              <button
                key={hit.id}
                class={`palette-item ${idx === activeIdx ? 'active' : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={(e) => executeHit(hit, e.shiftKey)}
              >
                <span class="cat-dot" style={{ background: hit.color }} />
                <div class="palette-item-meta">
                  <div class="palette-item-title">{hit.title}</div>
                  <div class="palette-item-sub">{hit.subtitle}</div>
                </div>
                <span class="badge-count">{hit.badge}</span>
              </button>
            ))
          )}
        </div>

        <div class="palette-footer">
          <span>↑↓ Navigate</span>
          <span>↵ Open & Inspect</span>
          <span>⇧↵ Pin Card Only</span>
        </div>
      </div>
    </div>
  );
}
