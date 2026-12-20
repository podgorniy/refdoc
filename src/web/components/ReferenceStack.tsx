import { useMemo, useState } from 'preact/hooks';
import type { DocRecord, EntityRecord, RefdocIndex } from '../../core/types.js';

export interface OpenRefCard {
  entityKey: string;
  pinned: boolean;
  collapsed: boolean;
  /** Entity key from which the user dug into this card (for grounding trail). */
  fromKey?: string;
}

interface ReferenceStackProps {
  index: RefdocIndex;
  activeDoc: DocRecord | null;
  cards: OpenRefCard[];
  trail: string[];
  activeTab: 'refs' | 'doc';
  onTabChange(tab: 'refs' | 'doc'): void;
  onDigInto(entityKey: string, fromKey?: string): void;
  onTogglePin(entityKey: string): void;
  onToggleCollapse(entityKey: string): void;
  onCloseCard(entityKey: string): void;
  onClearUnpinned(): void;
  onClearAll(): void;
  onJumpToDoc(docPath: string, anchorId?: string): void;
  onHighlightInDoc(entityKey: string): void;
  onOpenGraph(entityKey: string): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
}

function RefCardItem({
  index,
  card,
  onDigInto,
  onTogglePin,
  onToggleCollapse,
  onCloseCard,
  onJumpToDoc,
  onOpenGraph,
  onHoverEntity,
  onHoverLeave,
}: {
  index: RefdocIndex;
  card: OpenRefCard;
  onDigInto(entityKey: string, fromKey?: string): void;
  onTogglePin(entityKey: string): void;
  onToggleCollapse(entityKey: string): void;
  onCloseCard(entityKey: string): void;
  onJumpToDoc(docPath: string, anchorId?: string): void;
  onOpenGraph(entityKey: string): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
}) {
  const [defIdx, setDefIdx] = useState(0);
  const [showAllRefs, setShowAllRefs] = useState(false);

  const ent: EntityRecord | undefined = index.entities[card.entityKey];
  if (!ent) return null;

  const cat = index.categories.find((c) => c.id === ent.categoryId);
  const color = cat?.color ?? '#3b82f6';
  const parentEnt = ent.parentKey ? index.entities[ent.parentKey] : undefined;
  const fromEnt = card.fromKey ? index.entities[card.fromKey] : undefined;
  const activeDef = ent.definitions[Math.min(defIdx, Math.max(0, ent.definitions.length - 1))];

  const handleExcerptClick = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl && refEl.dataset.refKey) {
      ev.preventDefault();
      onDigInto(refEl.dataset.refKey, ent.key);
      return;
    }
    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink && docLink.dataset.docLink) {
      ev.preventDefault();
      onJumpToDoc(docLink.dataset.docLink, docLink.dataset.docHash);
    }
  };

  const handleExcerptOver = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl && refEl.dataset.refKey && refEl.dataset.refKey !== ent.key) {
      onHoverEntity(refEl.dataset.refKey, refEl.getBoundingClientRect(), 0);
    }
  };

  const handleExcerptOut = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) onHoverLeave(0);
  };

  // Deduplicate usages per (docPath, line)
  const uniqueUsages = useMemo(() => {
    const seen = new Set<string>();
    return ent.references.filter((r) => {
      const k = `${r.docPath}:${r.line}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [ent.references]);

  const visibleUsages = showAllRefs ? uniqueUsages : uniqueUsages.slice(0, 6);

  return (
    <div class={`ref-card ${card.pinned ? 'pinned' : ''}`}>
      <div class="ref-card-header">
        <button
          class="expand-caret"
          onClick={() => onToggleCollapse(ent.key)}
          title={card.collapsed ? 'Expand card' : 'Collapse card'}
        >
          {card.collapsed ? '▸' : '▾'}
        </button>
        <span class="cat-dot" style={{ background: color }} />
        {parentEnt && (
          <>
            <button
              class="mini-btn"
              onClick={() => onDigInto(parentEnt.key, ent.key)}
              title={`Open parent ${parentEnt.displayId}`}
            >
              {parentEnt.displayId}
            </button>
            <span style={{ color: 'var(--text-faint)' }}>›</span>
          </>
        )}
        <span class="entity-id-label" style={{ color, fontSize: '13px' }}>
          {ent.displayId}
        </span>
        {fromEnt && (
          <span
            style={{ fontSize: '10.5px', color: 'var(--text-faint)' }}
            title={`Opened from ${fromEnt.displayId}`}
          >
            ← {fromEnt.displayId}
          </span>
        )}
        <div class="popover-actions">
          <button
            class={`mini-btn ${card.pinned ? 'primary' : ''}`}
            onClick={() => onTogglePin(ent.key)}
            title={card.pinned ? 'Unpin card' : 'Pin card open'}
          >
            {card.pinned ? 'Pinned' : 'Pin'}
          </button>
          <button
            class="mini-btn"
            onClick={() => onOpenGraph(ent.key)}
            title="View grounding graph"
          >
            Graph
          </button>
          {activeDef && (
            <button
              class="mini-btn"
              onClick={() => onJumpToDoc(activeDef.docPath, activeDef.anchorId)}
              title={`Go to ${activeDef.docPath}:${activeDef.line}`}
            >
              Source ↗
            </button>
          )}
          <button
            class="mini-btn"
            onClick={() => onCloseCard(ent.key)}
            title="Close card"
          >
            ✕
          </button>
        </div>
      </div>

      {!card.collapsed && (
        <div class="ref-card-body">
          {ent.definitions.length > 1 && (
            <div class="def-tabs">
              {ent.definitions.map((d, idx) => (
                <button
                  key={`${d.docPath}:${d.line}:${idx}`}
                  class={`def-tab ${idx === defIdx ? 'active' : ''}`}
                  onClick={() => setDefIdx(idx)}
                >
                  {d.docPath.split('/').pop()}:{d.line}
                </button>
              ))}
            </div>
          )}

          {activeDef ? (
            <>
              <div
                class="markdown-body"
                onClick={handleExcerptClick}
                onMouseOver={handleExcerptOver}
                onMouseOut={handleExcerptOut}
                dangerouslySetInnerHTML={{ __html: activeDef.excerptHtml }}
              />
              <div
                style={{
                  marginTop: '6px',
                  fontSize: '11px',
                  color: 'var(--text-faint)',
                  fontFamily: 'var(--font-mono)',
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>
                  {activeDef.docPath}:{activeDef.line}
                </span>
                <span>{activeDef.kind}</span>
              </div>
            </>
          ) : (
            <div style={{ color: 'var(--warn)', fontSize: '12.5px' }}>
              Undefined ID — referenced in {uniqueUsages.length} location
              {uniqueUsages.length === 1 ? '' : 's'}.
            </div>
          )}

          {ent.childKeys.length > 0 && (
            <div class="ref-card-section">
              <div class="ref-card-section-title">
                <span>Sub-IDs ({ent.childKeys.length})</span>
              </div>
              <div class="chip-wrap">
                {ent.childKeys.map((ck) => {
                  const child = index.entities[ck];
                  if (!child) return null;
                  return (
                    <span
                      key={ck}
                      class="refdoc-ref"
                      style={{ '--ref-color': color } as unknown as Record<string, string>}
                      onClick={() => onDigInto(ck, ent.key)}
                      onMouseEnter={(e) =>
                        onHoverEntity(ck, (e.currentTarget as HTMLElement).getBoundingClientRect(), 0)
                      }
                      onMouseLeave={() => onHoverLeave(0)}
                    >
                      {child.displayId}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {ent.outgoingKeys.length > 0 && (
            <div class="ref-card-section">
              <div class="ref-card-section-title">
                <span>Uses / Grounded In ({ent.outgoingKeys.length})</span>
              </div>
              <div class="chip-wrap">
                {ent.outgoingKeys.map((ok) => {
                  const target = index.entities[ok];
                  if (!target) return null;
                  const tCat = index.categories.find((c) => c.id === target.categoryId);
                  return (
                    <span
                      key={ok}
                      class="refdoc-ref"
                      style={
                        { '--ref-color': tCat?.color ?? '#3b82f6' } as unknown as Record<string, string>
                      }
                      onClick={() => onDigInto(ok, ent.key)}
                      onMouseEnter={(e) =>
                        onHoverEntity(ok, (e.currentTarget as HTMLElement).getBoundingClientRect(), 0)
                      }
                      onMouseLeave={() => onHoverLeave(0)}
                    >
                      {target.displayId}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {uniqueUsages.length > 0 && (
            <div class="ref-card-section">
              <div class="ref-card-section-title">
                <span>Cited In ({uniqueUsages.length})</span>
                {uniqueUsages.length > 6 && (
                  <button
                    class="mini-btn"
                    onClick={() => setShowAllRefs((v) => !v)}
                  >
                    {showAllRefs ? 'Show less' : `Show all ${uniqueUsages.length}`}
                  </button>
                )}
              </div>
              {visibleUsages.map((u, idx) => (
                <div
                  key={`${u.docPath}:${u.line}:${idx}`}
                  class="usage-item"
                  onClick={() => onJumpToDoc(u.docPath)}
                >
                  <div class="usage-doc">
                    <span>{u.docPath}</span>
                    <span>L{u.line}</span>
                  </div>
                  <div class="usage-snippet">{u.snippet}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ReferenceStack({
  index,
  activeDoc,
  cards,
  trail,
  activeTab,
  onTabChange,
  onDigInto,
  onTogglePin,
  onToggleCollapse,
  onCloseCard,
  onClearUnpinned,
  onClearAll,
  onJumpToDoc,
  onHighlightInDoc,
  onOpenGraph,
  onHoverEntity,
  onHoverLeave,
}: ReferenceStackProps) {
  const [showAllBacklinks, setShowAllBacklinks] = useState(false);

  const catColor = (catId: string) =>
    index.categories.find((c) => c.id === catId)?.color ?? '#3b82f6';

  const groupedDocRefs = useMemo(() => {
    if (!activeDoc) return [];
    const map = new Map<string, typeof activeDoc.referenced>();
    for (const r of activeDoc.referenced) {
      const list = map.get(r.categoryId) ?? [];
      list.push(r);
      map.set(r.categoryId, list);
    }
    return index.categories
      .filter((c) => map.has(c.id))
      .map((c) => ({ cat: c, items: map.get(c.id)! }));
  }, [activeDoc, index.categories]);

  return (
    <aside class="right-panel">
      <div class="panel-tabs">
        <button
          class={`panel-tab ${activeTab === 'refs' ? 'active' : ''}`}
          onClick={() => onTabChange('refs')}
        >
          References <span class="badge-count">{cards.length}</span>
        </button>
        <button
          class={`panel-tab ${activeTab === 'doc' ? 'active' : ''}`}
          onClick={() => onTabChange('doc')}
        >
          In This Doc
          {activeDoc && <span class="badge-count">{activeDoc.referenced.length}</span>}
        </button>
      </div>

      {activeTab === 'refs' ? (
        <>
          {trail.length > 1 && (
            <div class="trail-bar" title="Reference exploration trail">
              <span class="trail-label">Trail:</span>
              {trail.slice(-7).map((k, idx, arr) => {
                const e = index.entities[k];
                return (
                  <span key={`${k}:${idx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <button
                      class="trail-crumb"
                      onClick={() => onDigInto(k)}
                    >
                      {e?.displayId ?? k}
                    </button>
                    {idx < arr.length - 1 && <span class="trail-sep">→</span>}
                  </span>
                );
              })}
            </div>
          )}

          {cards.length > 0 && (
            <div
              style={{
                padding: '6px 10px',
                borderBottom: '1px solid var(--border)',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '11.5px',
                color: 'var(--text-faint)',
              }}
            >
              <span>
                {cards.length} open ({cards.filter((c) => c.pinned).length} pinned)
              </span>
              <button
                class="mini-btn"
                style={{ marginLeft: 'auto' }}
                onClick={onClearUnpinned}
              >
                Clear unpinned
              </button>
              <button class="mini-btn" onClick={onClearAll}>
                Clear all
              </button>
            </div>
          )}

          <div class="panel-scroll">
            {cards.length === 0 ? (
              <div class="empty-state">
                <p style={{ margin: '0 0 8px' }}>
                  <strong>No open references yet.</strong>
                </p>
                <p style={{ margin: 0 }}>
                  Hover any highlighted ID for an instant recursive preview, or click IDs to stack
                  multiple references here and dig deeper through their definitions.
                </p>
              </div>
            ) : (
              cards.map((card) => (
                <RefCardItem
                  key={card.entityKey}
                  index={index}
                  card={card}
                  onDigInto={onDigInto}
                  onTogglePin={onTogglePin}
                  onToggleCollapse={onToggleCollapse}
                  onCloseCard={onCloseCard}
                  onJumpToDoc={onJumpToDoc}
                  onOpenGraph={onOpenGraph}
                  onHoverEntity={onHoverEntity}
                  onHoverLeave={onHoverLeave}
                />
              ))
            )}
          </div>
        </>
      ) : (
        <div class="panel-scroll">
          {!activeDoc ? (
            <div class="empty-state">No document selected.</div>
          ) : (
            <>
              {/* Defined in this doc */}
              {activeDoc.definedKeys.length > 0 && (
                <div class="ctx-block">
                  <div class="ctx-title">
                    <span>Defined Here</span>
                    <span class="badge-count">{activeDoc.definedKeys.length}</span>
                  </div>
                  <div class="chip-wrap">
                    {activeDoc.definedKeys.map((k) => {
                      const ent = index.entities[k];
                      if (!ent) return null;
                      const def = ent.definitions.find((d) => d.docPath === activeDoc.path);
                      return (
                        <span
                          key={k}
                          class="refdoc-ref"
                          style={
                            { '--ref-color': catColor(ent.categoryId) } as unknown as Record<
                              string,
                              string
                            >
                          }
                          onClick={() => {
                            if (def) onJumpToDoc(activeDoc.path, def.anchorId);
                            onDigInto(k);
                          }}
                          onMouseEnter={(e) =>
                            onHoverEntity(k, (e.currentTarget as HTMLElement).getBoundingClientRect(), 0)
                          }
                          onMouseLeave={() => onHoverLeave(0)}
                        >
                          {ent.displayId}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Referenced by this doc */}
              <div class="ctx-block">
                <div class="ctx-title">
                  <span>Referenced From This Doc</span>
                  <span class="badge-count">{activeDoc.referenced.length}</span>
                </div>
                {groupedDocRefs.length === 0 ? (
                  <div style={{ fontSize: '12px', color: 'var(--text-faint)' }}>
                    No cross-references detected in this file.
                  </div>
                ) : (
                  groupedDocRefs.map(({ cat, items }) => (
                    <div key={cat.id} style={{ marginBottom: '10px' }}>
                      <div
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          color: 'var(--text-muted)',
                          marginBottom: '4px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <span class="cat-dot" style={{ background: cat.color }} />
                        <span>{cat.label}</span>
                        <span style={{ color: 'var(--text-faint)' }}>({items.length})</span>
                      </div>
                      {items.map((r) => (
                        <div key={r.entityKey} class="ctx-ref-row">
                          <span
                            class="refdoc-ref"
                            style={{ '--ref-color': cat.color } as unknown as Record<string, string>}
                            onClick={() => onHighlightInDoc(r.entityKey)}
                            onMouseEnter={(e) =>
                              onHoverEntity(
                                r.entityKey,
                                (e.currentTarget as HTMLElement).getBoundingClientRect(),
                                0,
                              )
                            }
                            onMouseLeave={() => onHoverLeave(0)}
                            title="Click to highlight occurrences in document"
                          >
                            {r.displayId}
                          </span>
                          <span
                            style={{
                              fontSize: '11px',
                              color: 'var(--text-faint)',
                              fontFamily: 'var(--font-mono)',
                            }}
                          >
                            ×{r.count}
                          </span>
                          <button
                            class="mini-btn"
                            style={{ marginLeft: 'auto' }}
                            onClick={() => onDigInto(r.entityKey)}
                          >
                            Inspect
                          </button>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>

              {/* Backlinks */}
              {activeDoc.backlinks.length > 0 && (
                <div class="ctx-block">
                  <div class="ctx-title">
                    <span>Backlinks ({activeDoc.backlinks.length})</span>
                    {activeDoc.backlinks.length > 8 && (
                      <button
                        class="mini-btn"
                        onClick={() => setShowAllBacklinks((v) => !v)}
                      >
                        {showAllBacklinks ? 'Less' : 'All'}
                      </button>
                    )}
                  </div>
                  {(showAllBacklinks
                    ? activeDoc.backlinks
                    : activeDoc.backlinks.slice(0, 8)
                  ).map((bl, idx) => (
                    <div
                      key={`${bl.fromDocPath}:${bl.line}:${bl.viaEntityKey}:${idx}`}
                      class="usage-item"
                      onClick={() => onJumpToDoc(bl.fromDocPath)}
                    >
                      <div class="usage-doc">
                        <span>{bl.fromDocPath}</span>
                        <span>
                          via {bl.viaDisplayId} · L{bl.line}
                        </span>
                      </div>
                      <div class="usage-snippet">{bl.snippet}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Outline (TOC) */}
              {activeDoc.headings.length > 0 && (
                <div class="ctx-block">
                  <div class="ctx-title">
                    <span>Outline</span>
                  </div>
                  {activeDoc.headings.map((h) => (
                    <button
                      key={`${h.slug}:${h.line}`}
                      class="toc-link"
                      style={{ paddingLeft: `${Math.max(0, h.depth - 1) * 12 + 6}px` }}
                      onClick={() => onJumpToDoc(activeDoc.path, h.slug)}
                      title={h.text}
                    >
                      {h.text}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}
