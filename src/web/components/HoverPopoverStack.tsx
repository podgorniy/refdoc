import { useState } from 'preact/hooks';
import type { RefdocIndex } from '../../core/types.js';
import { getModKeySymbol, isNewTabModifier, type ModifierEventLike } from '../interactions.js';

export interface HoverLayer {
  entityKey: string;
  anchorRect: {
    top: number;
    left: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  depth: number;
}

interface HoverPopoverStackProps {
  index: RefdocIndex;
  layers: HoverLayer[];
  onKeepAlive(depth: number): void;
  onLeaveLayer(depth: number): void;
  onSpawnChild(entityKey: string, rect: DOMRect, parentDepth: number): void;
  onClickEntity(entityKey: string, ev?: ModifierEventLike, fromKey?: string): void;
  onPinEntity(entityKey: string, fromKey?: string): void;
  onJumpToDef(docPath: string, anchorId?: string): void;
  onOpenDocInNewTab(docPath: string, anchorId?: string): void;
  onOpenGraph(entityKey: string): void;
  onCloseAll(): void;
}

function computePopoverStyle(layer: HoverLayer): { top: string; left: string; zIndex: number } {
  const width = 410;
  const estHeight = 310;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 12;

  let left: number;
  let top: number;

  if (layer.depth === 0) {
    // Prefer below the hovered token, fallback above
    left = layer.anchorRect.left;
    if (left + width > vw - margin) {
      left = Math.max(margin, vw - width - margin);
    }
    if (layer.anchorRect.bottom + 8 + estHeight <= vh - margin) {
      top = layer.anchorRect.bottom + 8;
    } else if (layer.anchorRect.top - 8 - estHeight >= margin) {
      top = layer.anchorRect.top - estHeight - 8;
    } else {
      top = Math.max(margin, Math.min(layer.anchorRect.bottom + 8, vh - estHeight - margin));
    }
  } else {
    // Nested recursive popover: open neatly to the right (or left if near viewport edge)
    const offsetStep = 14;
    if (layer.anchorRect.right + 12 + width <= vw - margin) {
      left = layer.anchorRect.right + 12;
    } else if (layer.anchorRect.left - 12 - width >= margin) {
      left = layer.anchorRect.left - 12 - width;
    } else {
      left = Math.max(margin, vw - width - margin - layer.depth * offsetStep);
    }
    top = Math.max(margin, Math.min(layer.anchorRect.top - 16, vh - estHeight - margin));
  }

  return {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
    zIndex: 100 + layer.depth * 10,
  };
}

function SingleHoverCard({
  index,
  layer,
  onKeepAlive,
  onLeaveLayer,
  onSpawnChild,
  onClickEntity,
  onPinEntity,
  onJumpToDef,
  onOpenDocInNewTab,
  onOpenGraph,
  onCloseAll,
}: {
  index: RefdocIndex;
  layer: HoverLayer;
  onKeepAlive(depth: number): void;
  onLeaveLayer(depth: number): void;
  onSpawnChild(entityKey: string, rect: DOMRect, parentDepth: number): void;
  onClickEntity(entityKey: string, ev?: ModifierEventLike, fromKey?: string): void;
  onPinEntity(entityKey: string, fromKey?: string): void;
  onJumpToDef(docPath: string, anchorId?: string): void;
  onOpenDocInNewTab(docPath: string, anchorId?: string): void;
  onOpenGraph(entityKey: string): void;
  onCloseAll(): void;
}) {
  const [defIdx, setDefIdx] = useState(0);
  const ent = index.entities[layer.entityKey];
  if (!ent) return null;

  const cat = index.categories.find((c) => c.id === ent.categoryId);
  const color = cat?.color ?? '#3b82f6';
  const activeDef = ent.definitions[Math.min(defIdx, Math.max(0, ent.definitions.length - 1))];
  const parentEnt = ent.parentKey ? index.entities[ent.parentKey] : undefined;
  const style = computePopoverStyle(layer);

  const handleBodyMouseOver = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (!refEl) return;
    const childKey = refEl.dataset.refKey;
    if (childKey && childKey !== ent.key) {
      onSpawnChild(childKey, refEl.getBoundingClientRect(), layer.depth);
    }
  };

  const handleBodyMouseOut = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) {
      onLeaveLayer(layer.depth + 1);
    }
  };

  const handleBodyMouseDown = (ev: MouseEvent) => {
    if (!ev.shiftKey) return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) ev.preventDefault();
  };

  const handleBodyAuxClick = (ev: MouseEvent) => {
    if (ev.button !== 1) return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl && refEl.dataset.refKey) {
      ev.preventDefault();
      onClickEntity(refEl.dataset.refKey, ev, ent.key);
      onCloseAll();
      return;
    }
    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink && docLink.dataset.docLink) {
      ev.preventDefault();
      onOpenDocInNewTab(docLink.dataset.docLink, docLink.dataset.docHash);
      onCloseAll();
    }
  };

  const handleBodyClick = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) {
      ev.preventDefault();
      const childKey = refEl.dataset.refKey;
      if (childKey) {
        onClickEntity(childKey, ev, ent.key);
        onCloseAll();
      }
      return;
    }
    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink && docLink.dataset.docLink) {
      ev.preventDefault();
      if (isNewTabModifier(ev)) {
        onOpenDocInNewTab(docLink.dataset.docLink, docLink.dataset.docHash);
      } else {
        onJumpToDef(docLink.dataset.docLink, docLink.dataset.docHash);
      }
      onCloseAll();
    }
  };

  return (
    <div
      class="hover-popover"
      style={style}
      onMouseEnter={() => onKeepAlive(layer.depth)}
      onMouseLeave={() => onLeaveLayer(layer.depth)}
    >
      <div class="popover-header">
        {layer.depth > 0 && (
          <span class="popover-depth-badge" title="Nested reference depth">
            L{layer.depth + 1}
          </span>
        )}
        {parentEnt && (
          <>
            <button
              class="mini-btn"
              onClick={(e) => {
                onClickEntity(parentEnt.key, e, ent.key);
                onCloseAll();
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClickEntity(parentEnt.key, e, ent.key);
                  onCloseAll();
                }
              }}
              title={`Parent: ${parentEnt.displayId}`}
            >
              {parentEnt.displayId}
            </button>
            <span style={{ color: 'var(--text-faint)' }}>›</span>
          </>
        )}
        <span
          class="entity-id-label"
          style={{ color, fontSize: '12.5px' }}
        >
          {ent.displayId}
        </span>
        {cat && (
          <span class="badge-count" style={{ fontSize: '10.5px' }}>
            {cat.label}
          </span>
        )}
        <div class="popover-actions">
          <button
            class="mini-btn primary"
            onClick={() => {
              onPinEntity(ent.key);
              onCloseAll();
            }}
            title="Pin to Reference Stack"
          >
            Pin
          </button>
          <button
            class="mini-btn"
            onClick={() => {
              onOpenGraph(ent.key);
              onCloseAll();
            }}
            title="Open Grounding Graph"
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
                  onJumpToDef(activeDef.docPath, activeDef.anchorId);
                }
                onCloseAll();
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onOpenDocInNewTab(activeDef.docPath, activeDef.anchorId);
                  onCloseAll();
                }
              }}
              title={`Jump to ${activeDef.docPath}:${activeDef.line}`}
            >
              Def ↗
            </button>
          )}
        </div>
      </div>

      <div
        class="popover-body"
        onMouseOver={handleBodyMouseOver}
        onMouseOut={handleBodyMouseOut}
        onMouseDown={handleBodyMouseDown}
        onClick={handleBodyClick}
        onAuxClick={handleBodyAuxClick}
      >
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
          <div
            class="markdown-body"
            dangerouslySetInnerHTML={{ __html: activeDef.excerptHtml }}
          />
        ) : (
          <div style={{ color: 'var(--text-muted)', fontSize: '12.5px' }}>
            No canonical definition found in the indexed docs. Referenced{' '}
            <strong>{ent.references.length}</strong> time{ent.references.length === 1 ? '' : 's'}.
            {parentEnt && (
              <div style={{ marginTop: '6px' }}>
                Parent entity:{' '}
                <span
                  class="refdoc-ref"
                  data-ref-key={parentEnt.key}
                  style={{ '--ref-color': color } as unknown as Record<string, string>}
                >
                  {parentEnt.displayId}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <div class="popover-footer">
        {activeDef && (
          <span class="popover-source" title={activeDef.docPath}>
            {activeDef.docPath}:{activeDef.line}
          </span>
        )}
        <span style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>
          {ent.references.length} ref{ent.references.length === 1 ? '' : 's'}
          {ent.childKeys.length > 0 ? ` · ${ent.childKeys.length} sub` : ''}
          {ent.outgoingKeys.length > 0 ? ` · ${ent.outgoingKeys.length} uses` : ''}
        </span>
      </div>
      <div class="popover-hint">
        Click: source · {getModKeySymbol()}Click: new tab · ⇧Click: sidebar
      </div>
    </div>
  );
}

export function HoverPopoverStack(props: HoverPopoverStackProps) {
  if (props.layers.length === 0) return null;
  return (
    <>
      {props.layers.map((layer) => (
        <SingleHoverCard
          key={`${layer.depth}:${layer.entityKey}`}
          index={props.index}
          layer={layer}
          onKeepAlive={props.onKeepAlive}
          onLeaveLayer={props.onLeaveLayer}
          onSpawnChild={props.onSpawnChild}
          onClickEntity={props.onClickEntity}
          onPinEntity={props.onPinEntity}
          onJumpToDef={props.onJumpToDef}
          onOpenDocInNewTab={props.onOpenDocInNewTab}
          onOpenGraph={props.onOpenGraph}
          onCloseAll={props.onCloseAll}
        />
      ))}
    </>
  );
}
