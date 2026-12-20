import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { RefdocIndex, RenderedDocPayload } from '../core/types.js';
import {
  fetchDoc,
  fetchIndex,
  isStaticMode,
  NavigateEventPayload,
  subscribeEvents,
} from './api.js';
import { Sidebar } from './components/Sidebar.js';
import { DocReader } from './components/DocReader.js';
import { HoverLayer, HoverPopoverStack } from './components/HoverPopoverStack.js';
import { OpenRefCard, ReferenceStack } from './components/ReferenceStack.js';
import { CategoryMatrix, DiagnosticsView } from './components/CategoryMatrix.js';
import { EgoGraph } from './components/EgoGraph.js';
import { CommandPalette } from './components/CommandPalette.js';

type CenterMode = 'doc' | 'matrix' | 'diagnostics' | 'graph';

function readInitialHash(): {
  doc?: string;
  anchor?: string;
  mode?: CenterMode;
  focus?: string;
  pins: string[];
} {
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw) return { pins: [] };
  const params = new URLSearchParams(raw);
  const mode = params.get('mode') as CenterMode | null;
  const rawPins = params.getAll('pin').flatMap((v) => v.split(','));
  const pins = rawPins.map((s) => s.trim()).filter(Boolean);
  return {
    doc: params.get('doc') ?? undefined,
    anchor: params.get('anchor') ?? undefined,
    mode: mode && ['doc', 'matrix', 'diagnostics', 'graph'].includes(mode) ? mode : undefined,
    focus: params.get('focus') ?? undefined,
    pins,
  };
}

function writeHash(state: { doc?: string; mode?: CenterMode; focus?: string }) {
  const params = new URLSearchParams();
  if (state.mode && state.mode !== 'doc') params.set('mode', state.mode);
  if (state.doc) params.set('doc', state.doc);
  if (state.focus) params.set('focus', state.focus);
  const next = `#${params.toString()}`;
  if (window.location.hash !== next) {
    window.history.replaceState(null, '', next);
  }
}

export function App() {
  const [index, setIndex] = useState<RefdocIndex | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('refdoc-theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [centerMode, setCenterMode] = useState<CenterMode>('doc');
  const [activeDocPath, setActiveDocPath] = useState<string>('');
  const [docPayload, setDocPayload] = useState<RenderedDocPayload | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [scrollAnchor, setScrollAnchor] = useState<{ anchor: string; nonce: number } | null>(null);
  const [highlightedEntityKey, setHighlightedEntityKey] = useState<string | null>(null);
  const scrollNonceRef = useRef(0);
  const indexRef = useRef<RefdocIndex | null>(null);

  const requestScroll = useCallback((anchor: string) => {
    scrollNonceRef.current += 1;
    setScrollAnchor({ anchor, nonce: scrollNonceRef.current });
  }, []);

  const [matrixCategoryId, setMatrixCategoryId] = useState<string>('all');
  const [graphFocusKey, setGraphFocusKey] = useState<string>('');

  const [rightTab, setRightTab] = useState<'refs' | 'doc'>('refs');
  const [openCards, setOpenCards] = useState<OpenRefCard[]>([]);
  const [trail, setTrail] = useState<string[]>([]);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);

  // Recursive hover popover stack state + timers
  const [hoverLayers, setHoverLayers] = useState<HoverLayer[]>([]);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const docCacheRef = useRef<Map<string, RenderedDocPayload>>(new Map());
  const centerPaneRef = useRef<HTMLElement>(null);

  // Reset center scroll position when switching top-level views
  useEffect(() => {
    if (centerPaneRef.current) {
      centerPaneRef.current.scrollTop = 0;
    }
  }, [centerMode]);

  // Apply theme to document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('refdoc-theme', theme);
  }, [theme]);

  // Apply a navigation payload (used for both initial hash and live CLI remote navigation)
  const applyNavigation = useCallback(
    (payload: NavigateEventPayload, idx: RefdocIndex) => {
      setHoverLayers([]);
      setCenterMode(payload.mode);

      if (payload.docPath && idx.docs[payload.docPath]) {
        setActiveDocPath(payload.docPath);
        requestScroll(payload.anchorId ?? 'top');
      } else if (payload.anchorId) {
        requestScroll(payload.anchorId);
      }

      if (payload.focusKey && idx.entities[payload.focusKey]) {
        setGraphFocusKey(payload.focusKey);
      } else if (payload.mode === 'graph' && payload.pinKeys[0] && idx.entities[payload.pinKeys[0]]) {
        setGraphFocusKey(payload.pinKeys[0]);
      }

      const validPins = payload.pinKeys.filter((k) => Boolean(idx.entities[k]));
      if (validPins.length > 0) {
        setShowRight(true);
        setRightTab('refs');
        setOpenCards((prev) => {
          let next = [...prev];
          // Insert in reverse order so pinKeys[0] lands on top
          for (let i = validPins.length - 1; i >= 0; i--) {
            const key = validPins[i];
            const existingIdx = next.findIndex((c) => c.entityKey === key);
            if (existingIdx >= 0) {
              const existing = next.splice(existingIdx, 1)[0];
              next.unshift({ ...existing, collapsed: false, pinned: true });
            } else {
              next.unshift({ entityKey: key, pinned: true, collapsed: false });
            }
          }
          return next;
        });
        setTrail((prev) => {
          const next = [...prev];
          for (const k of validPins) {
            if (next[next.length - 1] !== k) next.push(k);
          }
          return next.slice(-16);
        });
      }

      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
    },
    [requestScroll],
  );

  // Load index initially and subscribe to SSE live updates
  const loadIndexData = useCallback(
    async (isReload = false) => {
      try {
        const idx = await fetchIndex();
        indexRef.current = idx;
        setIndex(idx);
        setIndexError(null);
        document.title = `${idx.title} — refdoc`;
        if (isReload) {
          docCacheRef.current.clear();
        }

        if (!isReload) {
          const init = readInitialHash();
          const startDoc =
            (init.doc && idx.docs[init.doc] ? init.doc : null) ??
            idx.docOrder.find((p) => /readme|model|features|index/i.test(p)) ??
            idx.docOrder[0] ??
            '';

          applyNavigation(
            {
              mode: init.mode ?? 'doc',
              docPath: startDoc || undefined,
              anchorId: init.anchor,
              pinKeys: init.pins,
              focusKey: init.focus,
            },
            idx,
          );
        }
      } catch (err) {
        setIndexError(err instanceof Error ? err.message : String(err));
      }
    },
    [applyNavigation],
  );

  useEffect(() => {
    loadIndexData(false);
    const unsub = subscribeEvents({
      onReindexed: () => loadIndexData(true),
      onNavigate: (payload) => {
        if (indexRef.current) {
          applyNavigation(payload, indexRef.current);
        }
      },
      onConnected: () => setLiveConnected(true),
    });
    return unsub;
  }, [loadIndexData, applyNavigation]);

  // Fetch active document whenever activeDocPath or index.generatedAt changes
  useEffect(() => {
    if (!activeDocPath || !index) return;
    let cancelled = false;
    const cached = docCacheRef.current.get(activeDocPath);
    if (cached) {
      setDocPayload(cached);
      setDocError(null);
      return;
    }

    setDocLoading(true);
    setDocError(null);
    fetchDoc(activeDocPath)
      .then((payload) => {
        if (cancelled) return;
        docCacheRef.current.set(activeDocPath, payload);
        setDocPayload(payload);
        setDocLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setDocError(err instanceof Error ? err.message : String(err));
        setDocLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeDocPath, index?.generatedAt]);

  // Sync URL hash
  useEffect(() => {
    if (!index) return;
    writeHash({
      doc: activeDocPath || undefined,
      mode: centerMode,
      focus: centerMode === 'graph' ? graphFocusKey : undefined,
    });
  }, [activeDocPath, centerMode, graphFocusKey, index]);

  // Global keyboard shortcuts (Cmd/Ctrl+K, Escape)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (ev.key === 'Escape') {
        setHoverLayers([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Hover popover orchestration (recursive!)
  const clearHoverTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleHoverEntity = useCallback((entityKey: string, rect: DOMRect, depth: number) => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
    }

    const snapshotRect = {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };

    openTimerRef.current = window.setTimeout(() => {
      setHoverLayers((prev) => {
        // Keep ancestor layers < depth, replace layer at depth, drop deeper ones
        const base = prev.filter((l) => l.depth < depth);
        // Prevent cycles in recursive hover
        if (base.some((l) => l.entityKey === entityKey)) return prev;
        if (depth >= 4) return prev; // cap recursion depth cleanly at 5 levels
        return [...base, { entityKey, anchorRect: snapshotRect, depth }];
      });
    }, depth === 0 ? 150 : 120);
  }, []);

  const handleKeepAlive = useCallback((_depth: number) => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const handleHoverLeave = useCallback((depth: number) => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      setHoverLayers((prev) => prev.filter((l) => l.depth < depth));
    }, 260);
  }, []);

  const closeAllHovers = useCallback(() => {
    clearHoverTimers();
    setHoverLayers([]);
  }, []);

  // Navigation & Reference Stack Actions
  const navigateToDoc = useCallback((docPath: string, anchorId?: string) => {
    setCenterMode('doc');
    setActiveDocPath(docPath);
    requestScroll(anchorId ?? 'top');
    closeAllHovers();
  }, [closeAllHovers, requestScroll]);

  const inspectEntity = useCallback(
    (entityKey: string, opts?: { pin?: boolean; fromKey?: string; jumpToDef?: boolean }) => {
      if (!index) return;
      const ent = index.entities[entityKey];
      if (!ent) return;

      // If it's a document entity and user requested jump (or shift+click), navigate straight to it
      if (opts?.jumpToDef && ent.definitions[0]) {
        navigateToDoc(ent.definitions[0].docPath, ent.definitions[0].anchorId);
      }

      setShowRight(true);
      setRightTab('refs');

      setOpenCards((prev) => {
        const existingIdx = prev.findIndex((c) => c.entityKey === entityKey);
        if (existingIdx >= 0) {
          const updated = [...prev];
          const existing = updated.splice(existingIdx, 1)[0];
          updated.unshift({
            ...existing,
            collapsed: false,
            pinned: opts?.pin ? true : existing.pinned,
            fromKey: opts?.fromKey ?? existing.fromKey,
          });
          return updated;
        }
        return [
          {
            entityKey,
            pinned: Boolean(opts?.pin),
            collapsed: false,
            fromKey: opts?.fromKey,
          },
          ...prev,
        ];
      });

      setTrail((prev) => {
        if (prev[prev.length - 1] === entityKey) return prev;
        return [...prev.slice(-15), entityKey];
      });
    },
    [index, navigateToDoc],
  );

  const openGraph = useCallback((entityKey: string) => {
    setGraphFocusKey(entityKey);
    setCenterMode('graph');
    closeAllHovers();
  }, [closeAllHovers]);

  const highlightInDoc = useCallback((entityKey: string) => {
    setCenterMode('doc');
    setHighlightedEntityKey((prev) => (prev === entityKey ? null : entityKey));
  }, []);

  if (indexError) {
    return (
      <div class="empty-state" style={{ marginTop: '80px', color: 'var(--danger)' }}>
        <h2>Failed to load refdoc index</h2>
        <p>{indexError}</p>
      </div>
    );
  }

  if (!index) {
    return (
      <div class="empty-state" style={{ marginTop: '80px' }}>
        Loading documentation index…
      </div>
    );
  }

  const activeDoc = activeDocPath ? index.docs[activeDocPath] ?? null : null;
  const diagTotal = index.diagnostics.danglingKeys.length;

  return (
    <div class="app-shell">
      <header class="top-bar">
        <div class="brand">
          <span class="brand-mark">R</span>
          <span>refdoc</span>
          <span style={{ color: 'var(--border-strong)' }}>/</span>
          <span class="brand-title" title={index.title}>
            {index.title}
          </span>
        </div>

        <nav class="nav-pills" aria-label="Workspace mode">
          <button
            class={`nav-pill ${centerMode === 'doc' ? 'active' : ''}`}
            onClick={() => setCenterMode('doc')}
          >
            Reader
          </button>
          <button
            class={`nav-pill ${centerMode === 'matrix' ? 'active' : ''}`}
            onClick={() => setCenterMode('matrix')}
          >
            Categories
          </button>
          <button
            class={`nav-pill ${centerMode === 'graph' ? 'active' : ''}`}
            onClick={() => {
              if (!graphFocusKey) {
                const firstGlobal = Object.values(index.entities).find(
                  (e) => e.scope === 'global' && e.categoryId !== 'docs' && e.outgoingKeys.length > 0,
                );
                if (firstGlobal) setGraphFocusKey(firstGlobal.key);
              }
              setCenterMode('graph');
            }}
          >
            Graph
          </button>
          <button
            class={`nav-pill ${centerMode === 'diagnostics' ? 'active' : ''}`}
            onClick={() => setCenterMode('diagnostics')}
          >
            Diagnostics
            {diagTotal > 0 && <span class="badge-count badge-warn">{diagTotal}</span>}
          </button>
        </nav>

        <div class="top-spacer" />

        <button class="search-trigger" onClick={() => setPaletteOpen(true)}>
          <span>Search IDs & docs…</span>
          <span class="kbd">⌘K</span>
        </button>

        {!isStaticMode() && liveConnected && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              fontSize: '11.5px',
              color: 'var(--text-faint)',
            }}
            title="Live watch connected"
          >
            <span class="live-dot" />
            Live
          </span>
        )}

        <button
          class={`icon-btn ${showLeft ? 'active' : ''}`}
          onClick={() => setShowLeft((v) => !v)}
          title="Toggle Left Sidebar"
        >
          ◧
        </button>
        <button
          class={`icon-btn ${showRight ? 'active' : ''}`}
          onClick={() => setShowRight((v) => !v)}
          title="Toggle Reference Stack"
        >
          ◨ {openCards.length > 0 ? openCards.length : ''}
        </button>
        <button
          class="icon-btn"
          onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          title="Toggle Dark / Light Theme"
        >
          {theme === 'dark' ? '☀' : '☾'}
        </button>
      </header>

      <div class="workspace">
        {showLeft && (
          <Sidebar
            index={index}
            activeDocPath={activeDocPath}
            activeEntityKey={openCards[0]?.entityKey}
            onSelectDoc={(p) => navigateToDoc(p)}
            onInspectEntity={(k, opts) => inspectEntity(k, opts)}
            onOpenCategoryMatrix={(catId) => {
              setMatrixCategoryId(catId);
              setCenterMode('matrix');
            }}
            onOpenDiagnostics={() => setCenterMode('diagnostics')}
            onHoverEntity={handleHoverEntity}
            onHoverLeave={handleHoverLeave}
          />
        )}

        <main class="center-pane" ref={centerPaneRef}>
          {centerMode === 'doc' && (
            <DocReader
              index={index}
              docPayload={docPayload}
              loading={docLoading}
              error={docError}
              scrollTargetAnchor={scrollAnchor}
              onAnchorScrolled={() => setScrollAnchor(null)}
              highlightedEntityKey={highlightedEntityKey}
              onClearHighlight={() => setHighlightedEntityKey(null)}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
              onClickEntity={(k, opts) => inspectEntity(k, opts)}
              onNavigateDoc={navigateToDoc}
            />
          )}

          {centerMode === 'matrix' && (
            <CategoryMatrix
              index={index}
              selectedCategoryId={matrixCategoryId}
              onSelectCategory={setMatrixCategoryId}
              onInspectEntity={(k) => inspectEntity(k, { pin: true })}
              onJumpToDef={navigateToDoc}
              onOpenGraph={openGraph}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
          )}

          {centerMode === 'diagnostics' && (
            <DiagnosticsView
              index={index}
              onInspectEntity={(k) => inspectEntity(k, { pin: true })}
              onJumpToDef={navigateToDoc}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
          )}

          {centerMode === 'graph' && (
            <EgoGraph
              index={index}
              focusKey={graphFocusKey}
              onFocusEntity={setGraphFocusKey}
              onInspectEntity={(k) => inspectEntity(k, { pin: true })}
              onJumpToDef={navigateToDoc}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
          )}
        </main>

        {showRight && (
          <ReferenceStack
            index={index}
            activeDoc={activeDoc}
            cards={openCards}
            trail={trail}
            activeTab={rightTab}
            onTabChange={setRightTab}
            onDigInto={(k, fromKey) => inspectEntity(k, { fromKey })}
            onTogglePin={(k) =>
              setOpenCards((prev) =>
                prev.map((c) => (c.entityKey === k ? { ...c, pinned: !c.pinned } : c)),
              )
            }
            onToggleCollapse={(k) =>
              setOpenCards((prev) =>
                prev.map((c) => (c.entityKey === k ? { ...c, collapsed: !c.collapsed } : c)),
              )
            }
            onCloseCard={(k) =>
              setOpenCards((prev) => prev.filter((c) => c.entityKey !== k))
            }
            onClearUnpinned={() => setOpenCards((prev) => prev.filter((c) => c.pinned))}
            onClearAll={() => {
              setOpenCards([]);
              setTrail([]);
            }}
            onJumpToDoc={navigateToDoc}
            onHighlightInDoc={highlightInDoc}
            onOpenGraph={openGraph}
            onHoverEntity={handleHoverEntity}
            onHoverLeave={handleHoverLeave}
          />
        )}
      </div>

      <HoverPopoverStack
        index={index}
        layers={hoverLayers}
        onKeepAlive={handleKeepAlive}
        onLeaveLayer={handleHoverLeave}
        onSpawnChild={(childKey, rect, parentDepth) =>
          handleHoverEntity(childKey, rect, parentDepth + 1)
        }
        onPinEntity={(k, fromKey) => inspectEntity(k, { pin: true, fromKey })}
        onJumpToDef={navigateToDoc}
        onOpenGraph={openGraph}
        onCloseAll={closeAllHovers}
      />

      <CommandPalette
        index={index}
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectDoc={navigateToDoc}
        onInspectEntity={(k, opts) => inspectEntity(k, opts)}
      />
    </div>
  );
}
