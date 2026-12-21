import { useMemo, useState } from 'preact/hooks';
import type { EntityRecord, RefdocIndex } from '../../core/types.js';
import { naturalCompare } from '../../core/utils.js';
import { isNewTabModifier, type ModifierEventLike } from '../interactions.js';

interface CategoryMatrixProps {
  index: RefdocIndex;
  selectedCategoryId: string;
  onSelectCategory(categoryId: string): void;
  onClickEntity(entityKey: string, ev?: ModifierEventLike): void;
  onInspectEntity(entityKey: string): void;
  onJumpToDef(docPath: string, anchorId?: string): void;
  onOpenDocInNewTab(docPath: string, anchorId?: string): void;
  onOpenGraph(entityKey: string): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
}

export function CategoryMatrix({
  index,
  selectedCategoryId,
  onSelectCategory,
  onClickEntity,
  onInspectEntity,
  onJumpToDef,
  onOpenDocInNewTab,
  onOpenGraph,
  onHoverEntity,
  onHoverLeave,
}: CategoryMatrixProps) {
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'id' | 'refs' | 'defs' | 'uses'>('id');
  const [statusFilter, setStatusFilter] = useState<'all' | 'defined' | 'dangling' | 'orphan'>('all');

  const activeCat =
    selectedCategoryId === 'all'
      ? null
      : index.categories.find((c) => c.id === selectedCategoryId) ?? null;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: EntityRecord[] = [];
    for (const ent of Object.values(index.entities)) {
      if (selectedCategoryId !== 'all' && ent.categoryId !== selectedCategoryId) continue;
      if (selectedCategoryId === 'all' && ent.scope === 'local') continue;

      if (statusFilter === 'defined' && ent.isDangling) continue;
      if (statusFilter === 'dangling' && !ent.isDangling) continue;
      if (statusFilter === 'orphan' && !ent.isOrphan) continue;

      if (q) {
        const def = ent.definitions[0];
        const hit =
          ent.displayId.toLowerCase().includes(q) ||
          (def?.title.toLowerCase().includes(q) ?? false) ||
          (def?.excerptMd.toLowerCase().includes(q) ?? false) ||
          (def?.docPath.toLowerCase().includes(q) ?? false);
        if (!hit) continue;
      }
      list.push(ent);
    }

    list.sort((a, b) => {
      if (sortBy === 'refs') return b.references.length - a.references.length || naturalCompare(a.displayId, b.displayId);
      if (sortBy === 'defs') return b.definitions.length - a.definitions.length || naturalCompare(a.displayId, b.displayId);
      if (sortBy === 'uses') return b.outgoingKeys.length - a.outgoingKeys.length || naturalCompare(a.displayId, b.displayId);
      return naturalCompare(a.displayId, b.displayId);
    });
    return list;
  }, [index.entities, selectedCategoryId, query, sortBy, statusFilter]);

  const catColor = (id: string) => index.categories.find((c) => c.id === id)?.color ?? '#3b82f6';

  return (
    <div class="matrix-page">
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>
          {activeCat ? activeCat.label : 'All Global IDs'}
        </h1>
        {activeCat && (
          <span
            class="doc-path-chip"
            style={{ fontSize: '11.5px' }}
            title="Detected or configured pattern"
          >
            {activeCat.patternSource}
          </span>
        )}
        <span class="badge-count">{rows.length} IDs</span>
      </div>

      <div class="matrix-toolbar">
        <select
          value={selectedCategoryId}
          onChange={(e) => onSelectCategory((e.target as HTMLSelectElement).value)}
        >
          <option value="all">All Global Categories</option>
          {index.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label} ({c.entityCount})
            </option>
          ))}
        </select>

        <input
          type="search"
          placeholder="Filter by ID, title, text, or file..."
          value={query}
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
        />

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(
              (e.target as HTMLSelectElement).value as 'all' | 'defined' | 'dangling' | 'orphan',
            )
          }
        >
          <option value="all">All statuses</option>
          <option value="defined">Defined</option>
          <option value="dangling">Undefined (dangling)</option>
          <option value="orphan">Orphan (unreferenced)</option>
        </select>

        <select
          value={sortBy}
          onChange={(e) =>
            setSortBy((e.target as HTMLSelectElement).value as 'id' | 'refs' | 'defs' | 'uses')
          }
        >
          <option value="id">Sort by ID</option>
          <option value="refs">Sort by most referenced</option>
          <option value="uses">Sort by grounding deps</option>
          <option value="defs">Sort by definition count</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <div class="empty-state">No IDs match the current filters.</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
        <table class="matrix-table">
          <thead>
            <tr>
              <th style={{ width: '150px' }}>ID</th>
              <th>Primary Definition</th>
              <th style={{ width: '160px' }}>Source</th>
              <th style={{ width: '75px' }}>Refs</th>
              <th style={{ width: '75px' }}>Uses</th>
              <th style={{ width: '100px' }}>Status</th>
              <th style={{ width: '130px' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 400).map((ent) => {
              const def = ent.definitions[0];
              const color = catColor(ent.categoryId);
              return (
                <tr key={ent.key}>
                  <td>
                    <span
                      class="refdoc-ref"
                      style={{ '--ref-color': color } as unknown as Record<string, string>}
                      onMouseDown={(e) => {
                        if (e.shiftKey) e.preventDefault();
                      }}
                      onClick={(e) => onClickEntity(ent.key, e)}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          onClickEntity(ent.key, e);
                        }
                      }}
                      onMouseEnter={(e) =>
                        onHoverEntity(
                          ent.key,
                          (e.currentTarget as HTMLElement).getBoundingClientRect(),
                          0,
                        )
                      }
                      onMouseLeave={() => onHoverLeave(0)}
                    >
                      {ent.displayId}
                    </span>
                    {ent.childKeys.length > 0 && (
                      <div style={{ fontSize: '11px', color: 'var(--text-faint)', marginTop: '3px' }}>
                        {ent.childKeys.length} sub-ID{ent.childKeys.length === 1 ? '' : 's'}
                      </div>
                    )}
                  </td>
                  <td>
                    {def ? (
                      <div
                        class="markdown-body"
                        style={{ fontSize: '12.8px', maxHeight: '84px', overflow: 'hidden' }}
                        dangerouslySetInnerHTML={{ __html: def.excerptHtml }}
                      />
                    ) : (
                      <span style={{ color: 'var(--text-faint)', fontStyle: 'italic' }}>
                        No definition found
                      </span>
                    )}
                  </td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: '11.5px', color: 'var(--text-muted)' }}>
                    {def ? (
                      <button
                        class="mini-btn"
                        style={{ fontFamily: 'var(--font-mono)', maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis' }}
                        onClick={(e) => {
                          if (isNewTabModifier(e)) {
                            onOpenDocInNewTab(def.docPath, def.anchorId);
                          } else {
                            onJumpToDef(def.docPath, def.anchorId);
                          }
                        }}
                        onAuxClick={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            onOpenDocInNewTab(def.docPath, def.anchorId);
                          }
                        }}
                        title={`${def.docPath}:${def.line}`}
                      >
                        {def.docPath.split('/').pop()}:{def.line}
                      </button>
                    ) : (
                      '—'
                    )}
                    {ent.definitions.length > 1 && (
                      <div style={{ fontSize: '10.5px', color: 'var(--text-faint)', marginTop: '3px' }}>
                        +{ent.definitions.length - 1} more
                      </div>
                    )}
                  </td>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{ent.references.length}</td>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{ent.outgoingKeys.length}</td>
                  <td>
                    {ent.isDangling ? (
                      <span class="status-pill status-danger">Undefined</span>
                    ) : ent.isOrphan ? (
                      <span class="status-pill status-warn">Orphan</span>
                    ) : ent.isMultiDefined ? (
                      <span class="status-pill status-warn">Multi ({ent.definitions.length})</span>
                    ) : (
                      <span class="status-pill status-ok">Defined</span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button class="mini-btn primary" onClick={() => onInspectEntity(ent.key)}>
                        Pin
                      </button>
                      <button class="mini-btn" onClick={() => onOpenGraph(ent.key)}>
                        Graph
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}

interface DiagnosticsViewProps {
  index: RefdocIndex;
  onClickEntity(entityKey: string, ev?: ModifierEventLike): void;
  onInspectEntity(entityKey: string): void;
  onJumpToDef(docPath: string, anchorId?: string): void;
  onOpenDocInNewTab(docPath: string, anchorId?: string): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
}

export function DiagnosticsView({
  index,
  onClickEntity,
  onInspectEntity,
  onJumpToDef,
  onOpenDocInNewTab,
  onHoverEntity,
  onHoverLeave,
}: DiagnosticsViewProps) {
  const [tab, setTab] = useState<'dangling' | 'orphan' | 'multi'>('dangling');

  const keys =
    tab === 'dangling'
      ? index.diagnostics.danglingKeys
      : tab === 'orphan'
        ? index.diagnostics.orphanKeys
        : index.diagnostics.multiDefinedKeys;

  const catColor = (id: string) => index.categories.find((c) => c.id === id)?.color ?? '#3b82f6';

  return (
    <div class="matrix-page">
      <h1 style={{ margin: '0 0 6px', fontSize: '1.5rem' }}>Documentation Diagnostics</h1>
      <p style={{ margin: '0 0 16px', color: 'var(--text-muted)' }}>
        Automatically detected cross-reference health checks across all {index.stats.docCount}{' '}
        indexed files.
      </p>

      <div class="nav-pills" style={{ display: 'inline-flex', marginBottom: '16px' }}>
        <button
          class={`nav-pill ${tab === 'dangling' ? 'active' : ''}`}
          onClick={() => setTab('dangling')}
        >
          Undefined / Dangling
          <span class="badge-count badge-warn">{index.diagnostics.danglingKeys.length}</span>
        </button>
        <button
          class={`nav-pill ${tab === 'orphan' ? 'active' : ''}`}
          onClick={() => setTab('orphan')}
        >
          Orphan Definitions
          <span class="badge-count">{index.diagnostics.orphanKeys.length}</span>
        </button>
        <button
          class={`nav-pill ${tab === 'multi' ? 'active' : ''}`}
          onClick={() => setTab('multi')}
        >
          Multi-Defined IDs
          <span class="badge-count">{index.diagnostics.multiDefinedKeys.length}</span>
        </button>
      </div>

      {keys.length === 0 ? (
        <div class="empty-state">Nothing to report in this category — everything looks clean!</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
        <table class="matrix-table">
          <thead>
            <tr>
              <th style={{ width: '160px' }}>ID</th>
              <th style={{ width: '160px' }}>Category</th>
              <th>Details</th>
              <th style={{ width: '110px' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {keys.slice(0, 300).map((k) => {
              const ent = index.entities[k];
              if (!ent) return null;
              const cat = index.categories.find((c) => c.id === ent.categoryId);
              const color = catColor(ent.categoryId);

              return (
                <tr key={k}>
                  <td>
                    <span
                      class="refdoc-ref"
                      style={{ '--ref-color': color } as unknown as Record<string, string>}
                      onMouseDown={(e) => {
                        if (e.shiftKey) e.preventDefault();
                      }}
                      onClick={(e) => onClickEntity(k, e)}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          onClickEntity(k, e);
                        }
                      }}
                      onMouseEnter={(e) =>
                        onHoverEntity(k, (e.currentTarget as HTMLElement).getBoundingClientRect(), 0)
                      }
                      onMouseLeave={() => onHoverLeave(0)}
                    >
                      {ent.displayId}
                    </span>
                  </td>
                  <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {cat?.label ?? ent.categoryId}
                  </td>
                  <td style={{ fontSize: '12.5px' }}>
                    {tab === 'dangling' && (
                      <span>
                        Referenced <strong>{ent.references.length}</strong> time
                        {ent.references.length === 1 ? '' : 's'} — first seen in{' '}
                        <code>
                          {ent.references[0]?.docPath}:{ent.references[0]?.line}
                        </code>
                        {ent.parentKey && index.entities[ent.parentKey] && (
                          <span style={{ color: 'var(--text-faint)' }}>
                            {' '}
                            (parent: {index.entities[ent.parentKey].displayId})
                          </span>
                        )}
                      </span>
                    )}
                    {tab === 'orphan' && ent.definitions[0] && (
                      <span>
                        Defined at{' '}
                        <code>
                          {ent.definitions[0].docPath}:{ent.definitions[0].line}
                        </code>{' '}
                        — {ent.definitions[0].title || 'no external references'}
                      </span>
                    )}
                    {tab === 'multi' && (
                      <div class="chip-wrap">
                        {ent.definitions.map((d, i) => (
                          <button
                            key={`${d.docPath}:${d.line}:${i}`}
                            class="mini-btn"
                            style={{ fontFamily: 'var(--font-mono)' }}
                            onClick={(e) => {
                              if (isNewTabModifier(e)) {
                                onOpenDocInNewTab(d.docPath, d.anchorId);
                              } else {
                                onJumpToDef(d.docPath, d.anchorId);
                              }
                            }}
                            onAuxClick={(e) => {
                              if (e.button === 1) {
                                e.preventDefault();
                                onOpenDocInNewTab(d.docPath, d.anchorId);
                              }
                            }}
                          >
                            {d.docPath}:{d.line}
                          </button>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <button class="mini-btn primary" onClick={() => onInspectEntity(k)}>
                      Inspect
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}
