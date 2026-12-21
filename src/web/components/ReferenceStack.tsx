import { useMemo, useState } from 'preact/hooks';
import type { DocRecord, EntityRecord, RefdocIndex } from '../../core/types.js';
import { getModKeySymbol, isNewTabModifier, type ModifierEventLike } from '../interactions.js';
import { AnswersPanel, countDraftAnswered, type AnswersPanelProps } from './AnswersPanel.js';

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
  activeTab: 'refs' | 'doc' | 'questions';
  width?: number;
  onTabChange(tab: 'refs' | 'doc' | 'questions'): void;
  answersProps?: Omit<AnswersPanelProps, 'compact'> | null;
  onClickEntity(entityKey: string, ev?: ModifierEventLike, fromKey?: string): void;
  onDigInto(entityKey: string, fromKey?: string): void;
  onTogglePin(entityKey: string): void;
  onToggleCollapse(entityKey: string): void;
  onSetAllCardsCollapsed(collapsed: boolean): void;
  onCloseCard(entityKey: string): void;
  onClearUnpinned(): void;
  onClearAll(): void;
  onJumpToDoc(docPath: string, anchorId?: string): void;
  onOpenDocInNewTab(docPath: string, anchorId?: string): void;
  onJumpToDocAndHighlight(docPath: string, entityKey: string): void;
  onHighlightInDoc(entityKey: string): void;
  onOpenGraph(entityKey: string): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
}

function RefCardItem({
  index,
  card,
  onClickEntity,
  onTogglePin,
  onToggleCollapse,
  onCloseCard,
  onJumpToDoc,
  onOpenDocInNewTab,
  onJumpToDocAndHighlight,
  onOpenGraph,
  onHoverEntity,
  onHoverLeave,
}: {
  index: RefdocIndex;
  card: OpenRefCard;
  onClickEntity(entityKey: string, ev?: ModifierEventLike, fromKey?: string): void;
  onTogglePin(entityKey: string): void;
  onToggleCollapse(entityKey: string): void;
  onCloseCard(entityKey: string): void;
  onJumpToDoc(docPath: string, anchorId?: string): void;
  onOpenDocInNewTab(docPath: string, anchorId?: string): void;
  onJumpToDocAndHighlight(docPath: string, entityKey: string): void;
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

  const handleExcerptMouseDown = (ev: MouseEvent) => {
    if (!ev.shiftKey) return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) ev.preventDefault();
  };

  const handleExcerptAuxClick = (ev: MouseEvent) => {
    if (ev.button !== 1) return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl && refEl.dataset.refKey) {
      ev.preventDefault();
      onClickEntity(refEl.dataset.refKey, ev, ent.key);
      return;
    }
    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink && docLink.dataset.docLink) {
      ev.preventDefault();
      onOpenDocInNewTab(docLink.dataset.docLink, docLink.dataset.docHash);
    }
  };

  const handleExcerptClick = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl && refEl.dataset.refKey) {
      ev.preventDefault();
      onClickEntity(refEl.dataset.refKey, ev, ent.key);
      return;
    }
    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink && docLink.dataset.docLink) {
      ev.preventDefault();
      if (isNewTabModifier(ev)) {
        onOpenDocInNewTab(docLink.dataset.docLink, docLink.dataset.docHash);
      } else {
        onJumpToDoc(docLink.dataset.docLink, docLink.dataset.docHash);
      }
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
    <div class={`ref-card ${card.pinned ? 'pinned' : ''} ${card.collapsed ? 'collapsed' : ''}`}>
      <div
        class="ref-card-header"
        onClick={(e) => {
          if ((e.target as HTMLElement | null)?.closest('button')) return;
          onToggleCollapse(ent.key);
        }}
        aria-expanded={!card.collapsed}
      >
        <button
          class="expand-caret"
          onClick={() => onToggleCollapse(ent.key)}
          title={card.collapsed ? 'Expand card' : 'Collapse card'}
          aria-label={card.collapsed ? `Expand ${ent.displayId}` : `Collapse ${ent.displayId}`}
        >
          {card.collapsed ? '▸' : '▾'}
        </button>
        <span class="cat-dot" style={{ background: color }} />
        {parentEnt && (
          <>
            <button
              class="mini-btn"
              onClick={(e) => onClickEntity(parentEnt.key, e, ent.key)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClickEntity(parentEnt.key, e, ent.key);
                }
              }}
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
        {card.collapsed && activeDef?.title && (
          <span class="ref-card-collapsed-title" title={activeDef.title}>
            {activeDef.title}
          </span>
        )}
        {!card.collapsed && fromEnt && (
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
              onClick={(e) => {
                if (isNewTabModifier(e)) {
                  onOpenDocInNewTab(activeDef.docPath, activeDef.anchorId);
                } else {
                  onJumpToDoc(activeDef.docPath, activeDef.anchorId);
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onOpenDocInNewTab(activeDef.docPath, activeDef.anchorId);
                }
              }}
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
                onMouseDown={handleExcerptMouseDown}
                onClick={handleExcerptClick}
                onAuxClick={handleExcerptAuxClick}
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
                      onMouseDown={(e) => {
                        if (e.shiftKey) e.preventDefault();
                      }}
                      onClick={(e) => onClickEntity(ck, e, ent.key)}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          onClickEntity(ck, e, ent.key);
                        }
                      }}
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
                      onMouseDown={(e) => {
                        if (e.shiftKey) e.preventDefault();
                      }}
                      onClick={(e) => onClickEntity(ok, e, ent.key)}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          onClickEntity(ok, e, ent.key);
                        }
                      }}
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
                  onClick={(e) => {
                    if (isNewTabModifier(e)) {
                      onOpenDocInNewTab(u.docPath);
                    } else {
                      onJumpToDocAndHighlight(u.docPath, ent.key);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onOpenDocInNewTab(u.docPath);
                    }
                  }}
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
  width,
  onTabChange,
  answersProps,
  onClickEntity,
  onDigInto,
  onTogglePin,
  onToggleCollapse,
  onSetAllCardsCollapsed,
  onCloseCard,
  onClearUnpinned,
  onClearAll,
  onJumpToDoc,
  onOpenDocInNewTab,
  onJumpToDocAndHighlight,
  onHighlightInDoc,
  onOpenGraph,
  onHoverEntity,
  onHoverLeave,
}: ReferenceStackProps) {
  const [showAllBacklinks, setShowAllBacklinks] = useState(false);
  const [collapsedDocSections, setCollapsedDocSections] = useState<Set<string>>(() => new Set());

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

  const visibleDocSectionIds = useMemo(() => {
    if (!activeDoc) return [];
    const ids: string[] = [];
    if (activeDoc.definedKeys.length > 0) ids.push('defined');
    ids.push('referenced');
    for (const { cat } of groupedDocRefs) {
      ids.push(`cat:${cat.id}`);
    }
    if (activeDoc.backlinks.length > 0) ids.push('backlinks');
    if (activeDoc.headings.length > 0) ids.push('outline');
    return ids;
  }, [activeDoc, groupedDocRefs]);

  const toggleDocSection = (sectionId: string) => {
    setCollapsedDocSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  };

  const allCardsCollapsed = cards.length > 0 && cards.every((c) => c.collapsed);
  const allDocSectionsCollapsed =
    visibleDocSectionIds.length > 0 &&
    visibleDocSectionIds.every((id) => collapsedDocSections.has(id));

  const toggleAllDocSections = () => {
    if (allDocSectionsCollapsed) {
      setCollapsedDocSections(new Set());
    } else {
      setCollapsedDocSections(new Set(visibleDocSectionIds));
    }
  };

  const modKey = getModKeySymbol();

  return (
    <aside class="right-panel" style={width ? { width: `${width}px` } : undefined}>
      <div class="panel-tabs">
        {answersProps && (
          <button
            class={`panel-tab ${activeTab === 'questions' ? 'active' : ''}`}
            onClick={() => onTabChange('questions')}
          >
            Questions
            <span
              class={`badge-count ${
                answersProps.data.sidecar.status === 'open' ||
                answersProps.data.sidecar.status === 'draft'
                  ? 'badge-warn'
                  : ''
              }`}
            >
              {countDraftAnswered(answersProps.data, answersProps.draftAnswers)}/
              {answersProps.data.summary.totalCount}
            </span>
          </button>
        )}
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

      {activeTab === 'questions' && answersProps ? (
        <div class="panel-scroll">
          <AnswersPanel {...answersProps} compact={true} />
        </div>
      ) : activeTab === 'refs' ? (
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
                      onClick={(ev) => onClickEntity(k, ev)}
                      onAuxClick={(ev) => {
                        if (ev.button === 1) {
                          ev.preventDefault();
                          onClickEntity(k, ev);
                        }
                      }}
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
            <div class="right-panel-toolbar">
              <span>
                {cards.length} open ({cards.filter((c) => c.pinned).length} pinned)
              </span>
              <button
                class="mini-btn"
                style={{ marginLeft: 'auto' }}
                onClick={() => onSetAllCardsCollapsed(!allCardsCollapsed)}
                title={allCardsCollapsed ? 'Expand all reference cards' : 'Collapse all reference cards'}
              >
                {allCardsCollapsed ? 'Expand all' : 'Collapse all'}
              </button>
              <button class="mini-btn" onClick={onClearUnpinned}>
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
                  Click any ID to jump to its source, {modKey}Click to open it in a new tab, or{' '}
                  <strong>⇧+Click</strong> to stack it here in the right sidebar.
                </p>
              </div>
            ) : (
              cards.map((card) => (
                <RefCardItem
                  key={card.entityKey}
                  index={index}
                  card={card}
                  onClickEntity={onClickEntity}
                  onTogglePin={onTogglePin}
                  onToggleCollapse={onToggleCollapse}
                  onCloseCard={onCloseCard}
                  onJumpToDoc={onJumpToDoc}
                  onOpenDocInNewTab={onOpenDocInNewTab}
                  onJumpToDocAndHighlight={onJumpToDocAndHighlight}
                  onOpenGraph={onOpenGraph}
                  onHoverEntity={onHoverEntity}
                  onHoverLeave={onHoverLeave}
                />
              ))
            )}
          </div>
        </>
      ) : (
        <>
          {activeDoc && visibleDocSectionIds.length > 0 && (
            <div class="right-panel-toolbar">
              <span>Document context</span>
              <button
                class="mini-btn"
                style={{ marginLeft: 'auto' }}
                onClick={toggleAllDocSections}
                title={allDocSectionsCollapsed ? 'Expand all sections' : 'Collapse all sections'}
              >
                {allDocSectionsCollapsed ? 'Expand all' : 'Collapse all'}
              </button>
            </div>
          )}
          <div class="panel-scroll">
            {!activeDoc ? (
              <div class="empty-state">No document selected.</div>
            ) : (
              <>
                {/* Defined in this doc */}
                {activeDoc.definedKeys.length > 0 && (
                  <div class="ctx-block">
                    <button
                      type="button"
                      class="ctx-title ctx-title-toggle"
                      onClick={() => toggleDocSection('defined')}
                      aria-expanded={!collapsedDocSections.has('defined')}
                    >
                      <span class="ctx-title-left">
                        <span class="expand-caret">
                          {collapsedDocSections.has('defined') ? '▸' : '▾'}
                        </span>
                        <span>Defined Here</span>
                      </span>
                      <span class="badge-count">{activeDoc.definedKeys.length}</span>
                    </button>
                    {!collapsedDocSections.has('defined') && (
                      <div class="chip-wrap">
                        {activeDoc.definedKeys.map((k) => {
                          const ent = index.entities[k];
                          if (!ent) return null;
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
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Referenced by this doc */}
                <div class="ctx-block">
                  <button
                    type="button"
                    class="ctx-title ctx-title-toggle"
                    onClick={() => toggleDocSection('referenced')}
                    aria-expanded={!collapsedDocSections.has('referenced')}
                  >
                    <span class="ctx-title-left">
                      <span class="expand-caret">
                        {collapsedDocSections.has('referenced') ? '▸' : '▾'}
                      </span>
                      <span>Referenced From This Doc</span>
                    </span>
                    <span class="badge-count">{activeDoc.referenced.length}</span>
                  </button>
                  {!collapsedDocSections.has('referenced') &&
                    (groupedDocRefs.length === 0 ? (
                      <div style={{ fontSize: '12px', color: 'var(--text-faint)' }}>
                        No cross-references detected in this file.
                      </div>
                    ) : (
                      groupedDocRefs.map(({ cat, items }) => {
                        const catSectionId = `cat:${cat.id}`;
                        const catCollapsed = collapsedDocSections.has(catSectionId);
                        return (
                          <div key={cat.id} style={{ marginBottom: '8px' }}>
                            <button
                              type="button"
                              class="ctx-subcat-toggle"
                              onClick={() => toggleDocSection(catSectionId)}
                              aria-expanded={!catCollapsed}
                            >
                              <span class="expand-caret">{catCollapsed ? '▸' : '▾'}</span>
                              <span class="cat-dot" style={{ background: cat.color }} />
                              <span>{cat.label}</span>
                              <span style={{ color: 'var(--text-faint)' }}>({items.length})</span>
                            </button>
                            {!catCollapsed &&
                              items.map((r) => (
                                <div key={r.entityKey} class="ctx-ref-row">
                                  <span
                                    class="refdoc-ref"
                                    style={{ '--ref-color': cat.color } as unknown as Record<string, string>}
                                    onMouseDown={(e) => {
                                      if (e.shiftKey) e.preventDefault();
                                    }}
                                    onClick={(e) => {
                                      if (isNewTabModifier(e) || e.shiftKey) {
                                        onClickEntity(r.entityKey, e);
                                      } else {
                                        onHighlightInDoc(r.entityKey);
                                      }
                                    }}
                                    onAuxClick={(e) => {
                                      if (e.button === 1) {
                                        e.preventDefault();
                                        onClickEntity(r.entityKey, e);
                                      }
                                    }}
                                    onMouseEnter={(e) =>
                                      onHoverEntity(
                                        r.entityKey,
                                        (e.currentTarget as HTMLElement).getBoundingClientRect(),
                                        0,
                                      )
                                    }
                                    onMouseLeave={() => onHoverLeave(0)}
                                    title={`Click to highlight in doc · ${modKey}Click: new tab · ⇧Click: sidebar`}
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
                        );
                      })
                    ))}
                </div>

                {/* Backlinks */}
                {activeDoc.backlinks.length > 0 && (
                  <div class="ctx-block">
                    <div class="ctx-title ctx-title-row">
                      <button
                        type="button"
                        class="ctx-title-toggle-inline"
                        onClick={() => toggleDocSection('backlinks')}
                        aria-expanded={!collapsedDocSections.has('backlinks')}
                      >
                        <span class="expand-caret">
                          {collapsedDocSections.has('backlinks') ? '▸' : '▾'}
                        </span>
                        <span>Backlinks ({activeDoc.backlinks.length})</span>
                      </button>
                      {!collapsedDocSections.has('backlinks') && activeDoc.backlinks.length > 8 && (
                        <button
                          class="mini-btn"
                          onClick={() => setShowAllBacklinks((v) => !v)}
                        >
                          {showAllBacklinks ? 'Less' : 'All'}
                        </button>
                      )}
                    </div>
                    {!collapsedDocSections.has('backlinks') &&
                      (showAllBacklinks
                        ? activeDoc.backlinks
                        : activeDoc.backlinks.slice(0, 8)
                      ).map((bl, idx) => (
                        <div
                          key={`${bl.fromDocPath}:${bl.line}:${bl.viaEntityKey}:${idx}`}
                          class="usage-item"
                          onClick={(e) => {
                            if (isNewTabModifier(e)) {
                              onOpenDocInNewTab(bl.fromDocPath);
                            } else {
                              onJumpToDocAndHighlight(bl.fromDocPath, bl.viaEntityKey);
                            }
                          }}
                          onAuxClick={(e) => {
                            if (e.button === 1) {
                              e.preventDefault();
                              onOpenDocInNewTab(bl.fromDocPath);
                            }
                          }}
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
                    <button
                      type="button"
                      class="ctx-title ctx-title-toggle"
                      onClick={() => toggleDocSection('outline')}
                      aria-expanded={!collapsedDocSections.has('outline')}
                    >
                      <span class="ctx-title-left">
                        <span class="expand-caret">
                          {collapsedDocSections.has('outline') ? '▸' : '▾'}
                        </span>
                        <span>Outline</span>
                      </span>
                      <span class="badge-count">{activeDoc.headings.length}</span>
                    </button>
                    {!collapsedDocSections.has('outline') &&
                      activeDoc.headings.map((h) => (
                        <button
                          key={`${h.slug}:${h.line}`}
                          class="toc-link"
                          style={{ paddingLeft: `${Math.max(0, h.depth - 1) * 12 + 6}px` }}
                          onClick={(e) => {
                            if (isNewTabModifier(e)) {
                              onOpenDocInNewTab(activeDoc.path, h.slug);
                            } else {
                              onJumpToDoc(activeDoc.path, h.slug);
                            }
                          }}
                          onAuxClick={(e) => {
                            if (e.button === 1) {
                              e.preventDefault();
                              onOpenDocInNewTab(activeDoc.path, h.slug);
                            }
                          }}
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
        </>
      )}
    </aside>
  );
}
