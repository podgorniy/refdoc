import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { AnswersSidecar, RefdocIndex, RenderedDocPayload } from '../core/types.js';
import {
  fetchDoc,
  fetchIndex,
  isStaticMode,
  NavigateEventPayload,
  saveAnswers,
  subscribeEvents,
} from './api.js';
import type { AnswersPanelProps, DraftAnswerEntry } from './components/AnswersPanel.js';
import {
  BrowserHistoryState,
  CenterMode,
  formatDocumentTitle,
  formatLocationLabel,
  isBrowserHistoryState,
  isSameLocation,
  NavHistoryEntry,
  NavLocation,
  parseHash,
  serializeLocationHash,
} from './history.js';
import {
  buildDocTabUrl,
  buildEntityTabUrl,
  ModifierEventLike,
  resolveRefClickAction,
} from './interactions.js';
import { Sidebar } from './components/Sidebar.js';
import { DocReader } from './components/DocReader.js';
import { HoverLayer, HoverPopoverStack } from './components/HoverPopoverStack.js';
import { OpenRefCard, ReferenceStack } from './components/ReferenceStack.js';
import { CategoryMatrix, DiagnosticsView } from './components/CategoryMatrix.js';
import { EgoGraph } from './components/EgoGraph.js';
import { CommandPalette } from './components/CommandPalette.js';

const SESSION_ID = `refdoc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function getDefaultDoc(idx: RefdocIndex): string {
  return (
    idx.docOrder.find((p) => /readme|model|features|index/i.test(p)) ??
    idx.docOrder[0] ??
    ''
  );
}

function getDefaultGraphFocus(idx: RefdocIndex): string {
  const firstGlobal = Object.values(idx.entities).find(
    (e) => e.scope === 'global' && e.categoryId !== 'docs' && e.outgoingKeys.length > 0,
  );
  return firstGlobal?.key ?? Object.keys(idx.entities)[0] ?? '';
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
  const [showRaw, setShowRaw] = useState(false);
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

  const [rightTab, setRightTab] = useState<'refs' | 'doc' | 'questions'>('refs');
  const [openCards, setOpenCards] = useState<OpenRefCard[]>([]);
  const [trail, setTrail] = useState<string[]>([]);

  // Stateful Q&A draft state for the active document (shared between inline panel & right tab)
  const [draftAnswers, setDraftAnswers] = useState<Record<string, DraftAnswerEntry>>({});
  const [draftSummaryNote, setDraftSummaryNote] = useState('');
  const [answersDirty, setAnswersDirty] = useState(false);
  const [answersEditing, setAnswersEditing] = useState(false);
  const [answersSaving, setAnswersSaving] = useState(false);
  const [answersError, setAnswersError] = useState<string | null>(null);
  const [answersConflict, setAnswersConflict] = useState<AnswersSidecar | null>(null);
  const answersDirtyRef = useRef(false);
  const activeDocPathRef = useRef('');
  const draftAnswersRef = useRef<Record<string, DraftAnswerEntry>>({});
  const draftSummaryNoteRef = useRef('');
  const answersEditingRef = useRef(false);
  const answersBaseRevisionRef = useRef<number | undefined>(undefined);
  const ownSaveInFlightRef = useRef(false);
  const lastOwnSavedRef = useRef<{ docPath: string; revision: number } | null>(null);
  const unsavedDraftsRef = useRef<
    Map<
      string,
      {
        answers: Record<string, DraftAnswerEntry>;
        summaryNote: string;
        baseRevision: number | undefined;
        editing: boolean;
      }
    >
  >(new Map());
  answersDirtyRef.current = answersDirty;
  activeDocPathRef.current = activeDocPath;
  draftAnswersRef.current = draftAnswers;
  draftSummaryNoteRef.current = draftSummaryNote;
  answersEditingRef.current = answersEditing;

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showLeft, setShowLeft] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('refdoc-show-left');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [showRight, setShowRight] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('refdoc-show-right');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('refdoc-left-width'));
      return Number.isFinite(n) && n >= 200 && n <= 480 ? n : 280;
    } catch {
      return 280;
    }
  });
  const [rightWidth, setRightWidth] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('refdoc-right-width'));
      return Number.isFinite(n) && n >= 280 && n <= 640 ? n : 400;
    } catch {
      return 400;
    }
  });

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('refdoc-show-left', showLeft ? '1' : '0');
      localStorage.setItem('refdoc-show-right', showRight ? '1' : '0');
      localStorage.setItem('refdoc-left-width', String(leftWidth));
      localStorage.setItem('refdoc-right-width', String(rightWidth));
    } catch {
      // ignore storage errors
    }
  }, [showLeft, showRight, leftWidth, rightWidth]);

  const startResize = useCallback(
    (side: 'left' | 'right', ev: MouseEvent) => {
      ev.preventDefault();
      const startX = ev.clientX;
      const startW = side === 'left' ? leftWidth : rightWidth;
      document.body.classList.add('resizing-panes');

      const onMove = (moveEv: MouseEvent) => {
        const delta = moveEv.clientX - startX;
        if (side === 'left') {
          setLeftWidth(Math.max(200, Math.min(480, Math.round(startW + delta))));
        } else {
          setRightWidth(Math.max(280, Math.min(640, Math.round(startW - delta))));
        }
      };

      const onUp = () => {
        document.body.classList.remove('resizing-panes');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [leftWidth, rightWidth],
  );

  // Synchronized browser + in-app navigation history
  const navStackRef = useRef<NavHistoryEntry[]>([]);
  const navIndexRef = useRef<number>(-1);
  const nextNavIdRef = useRef<number>(0);
  const browserSyncModeRef = useRef<'history' | 'hash' | 'memory'>('history');
  const lastSyncedHashRef = useRef<string>('');
  const pendingScrollRestoreRef = useRef<{
    mode: CenterMode;
    docPath: string;
    raw: boolean;
    scrollTop: number;
  } | null>(null);
  const [scrollRestoreNonce, setScrollRestoreNonce] = useState(0);
  const [navMeta, setNavMeta] = useState<{
    canGoBack: boolean;
    canGoForward: boolean;
    backLabel?: string;
    forwardLabel?: string;
  }>({ canGoBack: false, canGoForward: false });

  // Recursive hover popover stack state + timers
  const [hoverLayers, setHoverLayers] = useState<HoverLayer[]>([]);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const docCacheRef = useRef<Map<string, RenderedDocPayload>>(new Map());
  const centerPaneRef = useRef<HTMLElement>(null);

  // Restore saved scrollTop after Back/Forward navigation finishes rendering
  useEffect(() => {
    const pending = pendingScrollRestoreRef.current;
    if (!pending) return;
    if (pending.mode !== centerMode) return;
    if (
      pending.mode === 'doc' &&
      (docPayload?.path !== pending.docPath || showRaw !== pending.raw)
    ) {
      return;
    }
    pendingScrollRestoreRef.current = null;
    const targetTop = pending.scrollTop;
    requestAnimationFrame(() => {
      if (centerPaneRef.current) {
        centerPaneRef.current.scrollTop = targetTop;
      }
    });
  }, [centerMode, docPayload?.path, showRaw, scrollRestoreNonce]);

  // Apply theme to document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('refdoc-theme', theme);
  }, [theme]);

  // Hover popover orchestration (recursive!)
  const clearHoverTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeAllHovers = useCallback(() => {
    clearHoverTimers();
    setHoverLayers([]);
  }, [clearHoverTimers]);

  const syncNavMeta = useCallback(() => {
    const stack = navStackRef.current;
    const idx = navIndexRef.current;
    setNavMeta({
      canGoBack: idx > 0,
      canGoForward: idx >= 0 && idx < stack.length - 1,
      backLabel: idx > 0 ? stack[idx - 1]?.label : undefined,
      forwardLabel: idx >= 0 && idx < stack.length - 1 ? stack[idx + 1]?.label : undefined,
    });
  }, []);

  const saveCurrentScrollTop = useCallback(() => {
    const idx = navIndexRef.current;
    const entry = navStackRef.current[idx];
    if (entry && centerPaneRef.current) {
      entry.scrollTop = centerPaneRef.current.scrollTop;
    }
  }, []);

  const applyLocationToState = useCallback(
    (
      loc: NavLocation,
      idx: RefdocIndex,
      opts: { restoreScrollTop?: number; scrollToAnchor?: boolean } = {},
    ) => {
      closeAllHovers();
      setCenterMode(loc.mode);
      setShowRaw(Boolean(loc.raw));

      if (loc.docPath && idx.docs[loc.docPath]) {
        setActiveDocPath(loc.docPath);
      }

      if (loc.focusKey && idx.entities[loc.focusKey]) {
        setGraphFocusKey(loc.focusKey);
      } else if (loc.mode === 'graph') {
        const fallbackFocus = getDefaultGraphFocus(idx);
        if (fallbackFocus) setGraphFocusKey(fallbackFocus);
      }

      if (loc.matrixCategoryId) {
        setMatrixCategoryId(loc.matrixCategoryId);
      }

      document.title = formatDocumentTitle(loc, idx);

      if (typeof opts.restoreScrollTop === 'number') {
        setScrollAnchor(null);
        pendingScrollRestoreRef.current = {
          mode: loc.mode,
          docPath: loc.docPath,
          raw: Boolean(loc.raw),
          scrollTop: opts.restoreScrollTop,
        };
        setScrollRestoreNonce((n) => n + 1);
      } else {
        pendingScrollRestoreRef.current = null;
        if (loc.mode === 'doc') {
          if (opts.scrollToAnchor !== false) {
            requestScroll(loc.anchor ?? 'top');
          }
        } else {
          setScrollAnchor(null);
          requestAnimationFrame(() => {
            if (centerPaneRef.current) {
              centerPaneRef.current.scrollTop = 0;
            }
          });
        }
      }
    },
    [closeAllHovers, requestScroll],
  );

  const pushOrReplaceBrowser = useCallback((entry: NavHistoryEntry, replace: boolean) => {
    const hash = serializeLocationHash(entry.location);
    const state: BrowserHistoryState = {
      refdocSessionId: SESSION_ID,
      refdocNavId: entry.id,
      location: entry.location,
    };
    try {
      if (replace) {
        window.history.replaceState(state, '', hash);
      } else {
        window.history.pushState(state, '', hash);
      }
      browserSyncModeRef.current = 'history';
      lastSyncedHashRef.current = window.location.hash;
    } catch {
      try {
        if (replace) {
          window.location.replace(hash);
        } else {
          window.location.hash = hash;
        }
        browserSyncModeRef.current = 'hash';
        lastSyncedHashRef.current = window.location.hash;
      } catch {
        browserSyncModeRef.current = 'memory';
      }
    }
  }, []);

  const commitNavigation = useCallback(
    (
      patch: Partial<NavLocation>,
      opts?: { replace?: boolean; forceScroll?: boolean; indexOverride?: RefdocIndex },
    ) => {
      const idx = opts?.indexOverride ?? indexRef.current;
      if (!idx) return;

      const currentEntry = navStackRef.current[navIndexRef.current];
      const current = currentEntry?.location;

      const nextMode: CenterMode = patch.mode ?? current?.mode ?? 'doc';
      const candidateDoc = patch.docPath ?? current?.docPath ?? getDefaultDoc(idx);
      const nextDocPath = candidateDoc && idx.docs[candidateDoc] ? candidateDoc : getDefaultDoc(idx);

      let nextFocus = patch.focusKey ?? current?.focusKey;
      if (nextMode === 'graph' && (!nextFocus || !idx.entities[nextFocus])) {
        nextFocus = getDefaultGraphFocus(idx);
      }

      const nextCat = patch.matrixCategoryId ?? current?.matrixCategoryId ?? 'all';
      const nextAnchor =
        nextMode === 'doc'
          ? 'anchor' in patch
            ? patch.anchor === 'top'
              ? undefined
              : patch.anchor
            : undefined
          : undefined;
      const nextRaw =
        nextMode === 'doc' ? ('raw' in patch ? Boolean(patch.raw) : false) : false;

      const nextLoc: NavLocation = {
        mode: nextMode,
        docPath: nextDocPath,
        anchor: nextAnchor,
        raw: nextRaw,
        focusKey: nextFocus,
        matrixCategoryId: nextCat,
      };

      if (current && !opts?.replace && isSameLocation(current, nextLoc)) {
        if (nextLoc.mode === 'doc' && (nextLoc.anchor || opts?.forceScroll)) {
          requestScroll(nextLoc.anchor ?? 'top');
        }
        closeAllHovers();
        return;
      }

      if (!opts?.replace) {
        saveCurrentScrollTop();
      }

      const entry: NavHistoryEntry = {
        id: ++nextNavIdRef.current,
        location: nextLoc,
        label: formatLocationLabel(nextLoc, idx),
      };

      const isInitial = navStackRef.current.length === 0;
      if (opts?.replace || isInitial) {
        if (isInitial) {
          navStackRef.current = [entry];
          navIndexRef.current = 0;
        } else {
          navStackRef.current[navIndexRef.current] = entry;
        }
        pushOrReplaceBrowser(entry, true);
      } else {
        navStackRef.current = [...navStackRef.current.slice(0, navIndexRef.current + 1), entry];
        navIndexRef.current = navStackRef.current.length - 1;
        pushOrReplaceBrowser(entry, false);
      }

      applyLocationToState(nextLoc, idx, { scrollToAnchor: true });
      syncNavMeta();
    },
    [
      applyLocationToState,
      closeAllHovers,
      pushOrReplaceBrowser,
      requestScroll,
      saveCurrentScrollTop,
      syncNavMeta,
    ],
  );

  const goBack = useCallback(() => {
    const idx = indexRef.current;
    if (!idx || navIndexRef.current <= 0) return;
    saveCurrentScrollTop();
    if (browserSyncModeRef.current === 'memory') {
      navIndexRef.current -= 1;
      const target = navStackRef.current[navIndexRef.current];
      if (target) {
        applyLocationToState(target.location, idx, {
          restoreScrollTop: target.scrollTop,
          scrollToAnchor: target.scrollTop === undefined,
        });
      }
      syncNavMeta();
      return;
    }
    window.history.back();
  }, [applyLocationToState, saveCurrentScrollTop, syncNavMeta]);

  const goForward = useCallback(() => {
    const idx = indexRef.current;
    if (!idx || navIndexRef.current < 0 || navIndexRef.current >= navStackRef.current.length - 1) {
      return;
    }
    saveCurrentScrollTop();
    if (browserSyncModeRef.current === 'memory') {
      navIndexRef.current += 1;
      const target = navStackRef.current[navIndexRef.current];
      if (target) {
        applyLocationToState(target.location, idx, {
          restoreScrollTop: target.scrollTop,
          scrollToAnchor: target.scrollTop === undefined,
        });
      }
      syncNavMeta();
      return;
    }
    window.history.forward();
  }, [applyLocationToState, saveCurrentScrollTop, syncNavMeta]);

  // Listen to browser Back / Forward (popstate) and hashchange fallback
  useEffect(() => {
    const restoreFromHash = () => {
      const idx = indexRef.current;
      if (!idx) return;
      const parsed = parseHash(window.location.hash);
      const current = navStackRef.current[navIndexRef.current]?.location;
      const loc: NavLocation = {
        mode: parsed.mode ?? 'doc',
        docPath:
          (parsed.doc && idx.docs[parsed.doc] ? parsed.doc : undefined) ??
          current?.docPath ??
          getDefaultDoc(idx),
        anchor: parsed.anchor && parsed.anchor !== 'top' ? parsed.anchor : undefined,
        raw: Boolean(parsed.raw),
        focusKey:
          (parsed.focus && idx.entities[parsed.focus] ? parsed.focus : undefined) ??
          current?.focusKey,
        matrixCategoryId: parsed.cat ?? current?.matrixCategoryId ?? 'all',
      };

      // Check if hash matches an entry in our stack (e.g. hash-fallback mode)
      const stack = navStackRef.current;
      const curIdx = navIndexRef.current;
      if (curIdx > 0 && isSameLocation(stack[curIdx - 1].location, loc)) {
        navIndexRef.current = curIdx - 1;
        const target = stack[curIdx - 1];
        applyLocationToState(target.location, idx, {
          restoreScrollTop: target.scrollTop,
          scrollToAnchor: target.scrollTop === undefined,
        });
        syncNavMeta();
        return;
      }
      if (curIdx >= 0 && curIdx + 1 < stack.length && isSameLocation(stack[curIdx + 1].location, loc)) {
        navIndexRef.current = curIdx + 1;
        const target = stack[curIdx + 1];
        applyLocationToState(target.location, idx, {
          restoreScrollTop: target.scrollTop,
          scrollToAnchor: target.scrollTop === undefined,
        });
        syncNavMeta();
        return;
      }

      const entry: NavHistoryEntry = {
        id: ++nextNavIdRef.current,
        location: loc,
        label: formatLocationLabel(loc, idx),
      };
      navStackRef.current = [...stack.slice(0, curIdx + 1), entry];
      navIndexRef.current = navStackRef.current.length - 1;
      applyLocationToState(loc, idx, { scrollToAnchor: true });
      syncNavMeta();
    };

    const onPopState = (ev: PopStateEvent) => {
      const idx = indexRef.current;
      if (!idx) return;
      saveCurrentScrollTop();
      lastSyncedHashRef.current = window.location.hash;

      if (isBrowserHistoryState(ev.state) && ev.state.refdocSessionId === SESSION_ID) {
        const targetIdx = navStackRef.current.findIndex((e) => e.id === ev.state.refdocNavId);
        if (targetIdx >= 0) {
          navIndexRef.current = targetIdx;
          const target = navStackRef.current[targetIdx];
          applyLocationToState(target.location, idx, {
            restoreScrollTop: target.scrollTop,
            scrollToAnchor: target.scrollTop === undefined,
          });
          syncNavMeta();
          return;
        }
      }

      if (isBrowserHistoryState(ev.state)) {
        const rawLoc = ev.state.location;
        const loc: NavLocation = {
          mode: rawLoc.mode,
          docPath: rawLoc.docPath && idx.docs[rawLoc.docPath] ? rawLoc.docPath : getDefaultDoc(idx),
          anchor: rawLoc.anchor,
          raw: Boolean(rawLoc.raw),
          focusKey: rawLoc.focusKey && idx.entities[rawLoc.focusKey] ? rawLoc.focusKey : undefined,
          matrixCategoryId: rawLoc.matrixCategoryId ?? 'all',
        };
        const entry: NavHistoryEntry = {
          id: ++nextNavIdRef.current,
          location: loc,
          label: formatLocationLabel(loc, idx),
        };
        navStackRef.current = [entry];
        navIndexRef.current = 0;
        applyLocationToState(loc, idx, { scrollToAnchor: true });
        syncNavMeta();
        return;
      }

      restoreFromHash();
    };

    const onHashChange = () => {
      if (window.location.hash === lastSyncedHashRef.current) return;
      saveCurrentScrollTop();
      lastSyncedHashRef.current = window.location.hash;
      restoreFromHash();
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [applyLocationToState, saveCurrentScrollTop, syncNavMeta]);

  // Apply a navigation payload (used for both initial hash and live CLI remote navigation)
  const applyNavigation = useCallback(
    (
      payload: NavigateEventPayload & { matrixCategoryId?: string; raw?: boolean },
      idx: RefdocIndex,
      opts?: { replace?: boolean },
    ) => {
      const focusKey =
        payload.focusKey && idx.entities[payload.focusKey]
          ? payload.focusKey
          : payload.mode === 'graph' && payload.pinKeys[0] && idx.entities[payload.pinKeys[0]]
            ? payload.pinKeys[0]
            : undefined;

      commitNavigation(
        {
          mode: payload.mode,
          docPath: payload.docPath && idx.docs[payload.docPath] ? payload.docPath : undefined,
          anchor: payload.anchorId,
          raw: payload.raw,
          focusKey,
          matrixCategoryId: payload.matrixCategoryId,
        },
        { replace: opts?.replace, forceScroll: true, indexOverride: idx },
      );

      const validPins = payload.pinKeys.filter((k) => Boolean(idx.entities[k]));
      if (validPins.length > 0) {
        setShowRight(true);
        setRightTab('refs');
        setOpenCards((prev) => {
          const next = [...prev];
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
    [commitNavigation],
  );

  // Load index initially and subscribe to SSE live updates
  const loadIndexData = useCallback(
    async (isReload = false) => {
      try {
        const idx = await fetchIndex();
        indexRef.current = idx;
        setIndex(idx);
        setIndexError(null);
        if (isReload) {
          docCacheRef.current.clear();
          const current = navStackRef.current[navIndexRef.current]?.location;
          if (current) {
            document.title = formatDocumentTitle(current, idx);
          }
          return;
        }

        const init = parseHash(window.location.hash);
        const startDoc =
          (init.doc && idx.docs[init.doc] ? init.doc : null) ?? getDefaultDoc(idx);

        applyNavigation(
          {
            mode: init.mode ?? 'doc',
            docPath: startDoc || undefined,
            anchorId: init.anchor,
            pinKeys: init.pins,
            focusKey: init.focus,
            matrixCategoryId: init.cat,
            raw: init.raw,
          },
          idx,
          { replace: true },
        );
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
      onAnswersUpdated: (ev) => {
        const isOwn =
          ownSaveInFlightRef.current ||
          (lastOwnSavedRef.current?.docPath === ev.docPath &&
            ev.revision !== undefined &&
            lastOwnSavedRef.current?.revision === ev.revision);
        if (isOwn) return;
        docCacheRef.current.delete(ev.docPath);
        loadIndexData(true);
        if (ev.docPath === activeDocPathRef.current && answersDirtyRef.current) {
          showToast('Answers updated externally — save or reload to reconcile.');
        }
      },
      onNavigate: (payload) => {
        if (indexRef.current) {
          applyNavigation(payload, indexRef.current, { replace: false });
        }
      },
      onConnected: () => setLiveConnected(true),
    });
    return unsub;
  }, [loadIndexData, applyNavigation, showToast]);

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

  const hydrateDraftFromSidecar = useCallback((sidecar: AnswersSidecar, autoEdit?: boolean) => {
    const next: Record<string, DraftAnswerEntry> = {};
    for (const q of sidecar.questions) {
      const a = sidecar.answers[q.id];
      next[q.id] = {
        value: a ? a.value : null,
        note: a?.note ?? '',
      };
    }
    answersBaseRevisionRef.current = sidecar.revision;
    setDraftAnswers(next);
    setDraftSummaryNote(sidecar.summaryNote ?? '');
    setAnswersDirty(false);
    setAnswersError(null);
    setAnswersConflict(null);
    if (autoEdit !== undefined) {
      setAnswersEditing(autoEdit);
    } else {
      setAnswersEditing(sidecar.status === 'open' || sidecar.status === 'draft');
    }
  }, []);

  // Sync Q&A draft state when switching documents or receiving clean updates
  const lastHydratedDocRef = useRef<string>('');
  useEffect(() => {
    const docPath = docPayload?.path ?? '';
    const switchedDoc = docPath !== lastHydratedDocRef.current;
    const sidecar = docPayload?.answers?.sidecar;

    if (switchedDoc && lastHydratedDocRef.current && answersDirtyRef.current) {
      unsavedDraftsRef.current.set(lastHydratedDocRef.current, {
        answers: draftAnswersRef.current,
        summaryNote: draftSummaryNoteRef.current,
        baseRevision: answersBaseRevisionRef.current,
        editing: answersEditingRef.current,
      });
    }

    if (!sidecar) {
      if (switchedDoc) {
        lastHydratedDocRef.current = docPath;
        answersBaseRevisionRef.current = undefined;
        setDraftAnswers({});
        setDraftSummaryNote('');
        setAnswersDirty(false);
        setAnswersEditing(false);
        setAnswersError(null);
        setAnswersConflict(null);
        setRightTab((prev) => (prev === 'questions' ? 'refs' : prev));
      }
      return;
    }

    if (switchedDoc) {
      lastHydratedDocRef.current = docPath;
      const savedDraft = unsavedDraftsRef.current.get(docPath);
      if (savedDraft) {
        answersBaseRevisionRef.current = savedDraft.baseRevision;
        setDraftAnswers(savedDraft.answers);
        setDraftSummaryNote(savedDraft.summaryNote);
        setAnswersDirty(true);
        setAnswersEditing(savedDraft.editing);
        setAnswersError(null);
        setAnswersConflict(
          savedDraft.baseRevision !== undefined && sidecar.revision !== savedDraft.baseRevision
            ? sidecar
            : null,
        );
      } else {
        hydrateDraftFromSidecar(sidecar);
      }
      if (sidecar.status === 'open' || sidecar.status === 'draft') {
        setRightTab('questions');
      }
    } else if (!answersDirtyRef.current) {
      hydrateDraftFromSidecar(sidecar);
    } else if (
      answersBaseRevisionRef.current !== undefined &&
      sidecar.revision !== answersBaseRevisionRef.current
    ) {
      setAnswersConflict(sidecar);
    }
  }, [docPayload, hydrateDraftFromSidecar]);

  const handleChangeAnswer = useCallback((qid: string, value: string | string[] | null) => {
    setDraftAnswers((prev) => ({
      ...prev,
      [qid]: { value, note: prev[qid]?.note ?? '' },
    }));
    setAnswersDirty(true);
    setAnswersError(null);
  }, []);

  const handleChangeAnswerNote = useCallback((qid: string, note: string) => {
    setDraftAnswers((prev) => ({
      ...prev,
      [qid]: { value: prev[qid]?.value ?? null, note },
    }));
    setAnswersDirty(true);
    setAnswersError(null);
  }, []);

  const handleChangeSummaryNote = useCallback((note: string) => {
    setDraftSummaryNote(note);
    setAnswersDirty(true);
    setAnswersError(null);
  }, []);

  const handleUseRecommended = useCallback(() => {
    const sidecar = docPayload?.answers?.sidecar;
    if (!sidecar) return;
    setDraftAnswers((prev) => {
      const next = { ...prev };
      for (const q of sidecar.questions) {
        if (q.default !== undefined) {
          next[q.id] = {
            value: Array.isArray(q.default) ? [...q.default] : q.default,
            note: prev[q.id]?.note ?? '',
          };
        }
      }
      return next;
    });
    setAnswersDirty(true);
    setAnswersError(null);
  }, [docPayload]);

  const handleReloadLatestAnswers = useCallback(() => {
    unsavedDraftsRef.current.delete(activeDocPath);
    if (answersConflict) {
      hydrateDraftFromSidecar(answersConflict);
      docCacheRef.current.delete(activeDocPath);
      loadIndexData(true);
      return;
    }
    const sidecar = docPayload?.answers?.sidecar;
    if (sidecar) {
      hydrateDraftFromSidecar(sidecar);
    }
  }, [activeDocPath, answersConflict, docPayload, hydrateDraftFromSidecar, loadIndexData]);

  const handleSaveAnswers = useCallback(
    async (action: 'draft' | 'submit', forceOverwrite = false) => {
      const ansData = docPayload?.answers;
      if (!docPayload || !ansData) return;
      setAnswersSaving(true);
      setAnswersError(null);
      ownSaveInFlightRef.current = true;

      const expectedRevision = forceOverwrite
        ? answersConflict?.revision ?? ansData.sidecar.revision
        : answersBaseRevisionRef.current ?? ansData.sidecar.revision;

      try {
        const res = await saveAnswers({
          path: docPayload.path,
          action,
          expectedRevision,
          answers: draftAnswers,
          summaryNote: draftSummaryNote,
        });

        if (res.ok) {
          lastOwnSavedRef.current = { docPath: docPayload.path, revision: res.sidecar.revision };
          unsavedDraftsRef.current.delete(docPayload.path);
          const nextAnswers = res.answers ?? {
            ...ansData,
            sidecar: res.sidecar,
            summary: res.summary ?? ansData.summary,
          };
          const nextPayload: RenderedDocPayload = {
            ...docPayload,
            doc: {
              ...docPayload.doc,
              answersSummary: nextAnswers.summary,
            },
            answers: nextAnswers,
          };
          docCacheRef.current.set(docPayload.path, nextPayload);
          setDocPayload(nextPayload);
          setIndex((prev) => {
            if (!prev || !prev.docs[docPayload.path]) return prev;
            return {
              ...prev,
              docs: {
                ...prev.docs,
                [docPayload.path]: {
                  ...prev.docs[docPayload.path],
                  answersSummary: nextAnswers.summary,
                },
              },
            };
          });
          hydrateDraftFromSidecar(res.sidecar, action === 'draft');
          showToast(action === 'submit' ? 'Answers submitted.' : 'Draft saved.');
          return;
        }

        if (res.status === 409 && res.latest) {
          setAnswersConflict(res.latest);
          setAnswersError(res.error);
          return;
        }

        setAnswersError(res.error);
      } finally {
        ownSaveInFlightRef.current = false;
        setAnswersSaving(false);
      }
    },
    [
      answersConflict,
      docPayload,
      draftAnswers,
      draftSummaryNote,
      hydrateDraftFromSidecar,
      showToast,
    ],
  );

  // Global keyboard shortcuts (Cmd/Ctrl+K, Escape, Alt+Left / Alt+Right)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (ev.key === 'Escape') {
        setHoverLayers([]);
      } else if (
        ev.altKey &&
        !ev.metaKey &&
        !ev.ctrlKey &&
        !ev.shiftKey &&
        !isEditableTarget(ev.target)
      ) {
        if (ev.key === 'ArrowLeft') {
          ev.preventDefault();
          goBack();
        } else if (ev.key === 'ArrowRight') {
          ev.preventDefault();
          goForward();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goBack, goForward]);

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

  // Navigation & Reference Stack Actions
  const navigateToDoc = useCallback(
    (docPath: string, anchorId?: string) => {
      commitNavigation(
        {
          mode: 'doc',
          docPath,
          anchor: anchorId,
          raw: false,
        },
        { forceScroll: true },
      );
    },
    [commitNavigation],
  );

  const toggleRawMarkdown = useCallback(() => {
    commitNavigation({
      mode: 'doc',
      docPath: activeDocPath,
      anchor: undefined,
      raw: !showRaw,
    });
  }, [activeDocPath, commitNavigation, showRaw]);

  const openMatrix = useCallback(
    (catId?: string) => {
      commitNavigation({
        mode: 'matrix',
        matrixCategoryId: catId ?? matrixCategoryId,
      });
    },
    [commitNavigation, matrixCategoryId],
  );

  const openGraph = useCallback(
    (entityKey?: string) => {
      commitNavigation({
        mode: 'graph',
        focusKey: entityKey || graphFocusKey || undefined,
      });
    },
    [commitNavigation, graphFocusKey],
  );

  const openDiagnostics = useCallback(() => {
    commitNavigation({ mode: 'diagnostics' });
  }, [commitNavigation]);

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

  const highlightInDoc = useCallback(
    (entityKey: string) => {
      if (centerMode !== 'doc') {
        commitNavigation({ mode: 'doc', docPath: activeDocPath, raw: false });
      }
      setHighlightedEntityKey((prev) => (prev === entityKey ? null : entityKey));
    },
    [activeDocPath, centerMode, commitNavigation],
  );

  const openDocInNewTab = useCallback((docPath: string, anchorId?: string) => {
    const url = buildDocTabUrl(docPath, anchorId, window.location.href);
    window.open(url, '_blank', 'noopener');
  }, []);

  const jumpToDocAndHighlight = useCallback(
    (docPath: string, entityKey: string) => {
      commitNavigation({ mode: 'doc', docPath, raw: false });
      setHighlightedEntityKey(entityKey);
    },
    [commitNavigation],
  );

  const handleReferenceClick = useCallback(
    (entityKey: string, ev?: ModifierEventLike, opts?: { fromKey?: string; pin?: boolean }) => {
      if (!index) return;
      const ent = index.entities[entityKey];
      if (!ent) return;

      const action = resolveRefClickAction(ev);
      closeAllHovers();

      if (action === 'open-source-new-tab') {
        if (!ent.definitions[0]) {
          showToast(`No definition to go to for ${ent.displayId}`);
        }
        const url = buildEntityTabUrl(ent, window.location.href);
        window.open(url, '_blank', 'noopener');
        return;
      }

      if (action === 'open-sidebar') {
        inspectEntity(entityKey, { fromKey: opts?.fromKey, pin: opts?.pin });
        return;
      }

      if (ent.definitions[0]) {
        navigateToDoc(ent.definitions[0].docPath, ent.definitions[0].anchorId);
      } else {
        showToast(`No definition to go to for ${ent.displayId}`);
        inspectEntity(entityKey, { fromKey: opts?.fromKey });
      }
    },
    [closeAllHovers, index, inspectEntity, navigateToDoc, showToast],
  );

  const setAllCardsCollapsed = useCallback((collapsed: boolean) => {
    setOpenCards((prev) => prev.map((c) => ({ ...c, collapsed })));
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
  const activeAnswersProps: Omit<AnswersPanelProps, 'compact'> | null =
    docPayload?.answers && docPayload.path === activeDocPath
      ? {
          docPath: docPayload.path,
          data: docPayload.answers,
          draftAnswers,
          draftSummaryNote,
          dirty: answersDirty,
          editing: answersEditing,
          saving: answersSaving,
          error: answersError,
          conflictLatest: answersConflict,
          onChangeAnswer: handleChangeAnswer,
          onChangeNote: handleChangeAnswerNote,
          onChangeSummaryNote: handleChangeSummaryNote,
          onUseRecommended: handleUseRecommended,
          onSave: handleSaveAnswers,
          onSetEditing: setAnswersEditing,
          onReloadLatest: handleReloadLatestAnswers,
          onJumpToAnchor: (anchor) =>
            commitNavigation(
              { mode: 'doc', docPath: activeDocPath, anchor, raw: false },
              { forceScroll: true },
            ),
          onHoverEntity: handleHoverEntity,
          onHoverLeave: handleHoverLeave,
          onClickEntity: (k, ev) => handleReferenceClick(k, ev),
          onNavigateDoc: navigateToDoc,
          onOpenDocInNewTab: openDocInNewTab,
        }
      : null;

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

        <div class="history-nav" role="group" aria-label="Navigation history">
          <button
            class="icon-btn history-btn"
            disabled={!navMeta.canGoBack}
            onClick={goBack}
            title={navMeta.backLabel ? `Back to ${navMeta.backLabel} (Alt+←)` : 'Back (Alt+←)'}
            aria-label={navMeta.backLabel ? `Back to ${navMeta.backLabel}` : 'Back'}
          >
            ←
          </button>
          <button
            class="icon-btn history-btn"
            disabled={!navMeta.canGoForward}
            onClick={goForward}
            title={
              navMeta.forwardLabel
                ? `Forward to ${navMeta.forwardLabel} (Alt+→)`
                : 'Forward (Alt+→)'
            }
            aria-label={navMeta.forwardLabel ? `Forward to ${navMeta.forwardLabel}` : 'Forward'}
          >
            →
          </button>
        </div>

        <nav class="nav-pills" aria-label="Workspace mode">
          <button
            class={`nav-pill ${centerMode === 'doc' ? 'active' : ''}`}
            onClick={() => commitNavigation({ mode: 'doc', docPath: activeDocPath, raw: false })}
          >
            Reader
          </button>
          <button
            class={`nav-pill ${centerMode === 'matrix' ? 'active' : ''}`}
            onClick={() => openMatrix()}
          >
            Categories
          </button>
          <button
            class={`nav-pill ${centerMode === 'graph' ? 'active' : ''}`}
            onClick={() => openGraph()}
          >
            Graph
          </button>
          <button
            class={`nav-pill ${centerMode === 'diagnostics' ? 'active' : ''}`}
            onClick={openDiagnostics}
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
          <>
            <Sidebar
              index={index}
              activeDocPath={activeDocPath}
              activeEntityKey={openCards[0]?.entityKey}
              width={leftWidth}
              onSelectDoc={(p) => navigateToDoc(p)}
              onOpenDocInNewTab={openDocInNewTab}
              onClickEntity={(k, ev) => handleReferenceClick(k, ev)}
              onOpenCategoryMatrix={(catId) => openMatrix(catId)}
              onOpenDiagnostics={openDiagnostics}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
            <div
              class="pane-resizer"
              onMouseDown={(e) => startResize('left', e)}
              title="Drag to resize left sidebar"
              role="separator"
              aria-orientation="vertical"
            />
          </>
        )}

        <main class="center-pane" ref={centerPaneRef}>
          {centerMode === 'doc' && (
            <DocReader
              index={index}
              docPayload={docPayload}
              loading={docLoading}
              error={docError}
              showRaw={showRaw}
              onToggleRaw={toggleRawMarkdown}
              scrollTargetAnchor={scrollAnchor}
              onAnchorScrolled={() => setScrollAnchor(null)}
              highlightedEntityKey={highlightedEntityKey}
              onClearHighlight={() => setHighlightedEntityKey(null)}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
              onClickEntity={(k, ev) => handleReferenceClick(k, ev)}
              onInspectEntity={(k, opts) => inspectEntity(k, opts)}
              onNavigateDoc={navigateToDoc}
              onOpenDocInNewTab={openDocInNewTab}
              answersProps={activeAnswersProps}
              onOpenQuestionsPane={() => {
                setShowRight(true);
                setRightTab('questions');
              }}
            />
          )}

          {centerMode === 'matrix' && (
            <CategoryMatrix
              index={index}
              selectedCategoryId={matrixCategoryId}
              onSelectCategory={(catId) => openMatrix(catId)}
              onClickEntity={(k, ev) => handleReferenceClick(k, ev)}
              onInspectEntity={(k) => inspectEntity(k, { pin: true })}
              onJumpToDef={navigateToDoc}
              onOpenDocInNewTab={openDocInNewTab}
              onOpenGraph={(k) => openGraph(k)}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
          )}

          {centerMode === 'diagnostics' && (
            <DiagnosticsView
              index={index}
              onClickEntity={(k, ev) => handleReferenceClick(k, ev)}
              onInspectEntity={(k) => inspectEntity(k, { pin: true })}
              onJumpToDef={navigateToDoc}
              onOpenDocInNewTab={openDocInNewTab}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
          )}

          {centerMode === 'graph' && (
            <EgoGraph
              index={index}
              focusKey={graphFocusKey}
              onFocusEntity={(k) => openGraph(k)}
              onInspectEntity={(k) => inspectEntity(k, { pin: true })}
              onJumpToDef={navigateToDoc}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
          )}
        </main>

        {showRight && (
          <>
            <div
              class="pane-resizer"
              onMouseDown={(e) => startResize('right', e)}
              title="Drag to resize right sidebar"
              role="separator"
              aria-orientation="vertical"
            />
            <ReferenceStack
              index={index}
              activeDoc={activeDoc}
              cards={openCards}
              trail={trail}
              activeTab={rightTab}
              width={rightWidth}
              onTabChange={setRightTab}
              answersProps={activeAnswersProps}
              onClickEntity={(k, ev, fromKey) => handleReferenceClick(k, ev, { fromKey })}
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
              onSetAllCardsCollapsed={setAllCardsCollapsed}
              onCloseCard={(k) =>
                setOpenCards((prev) => prev.filter((c) => c.entityKey !== k))
              }
              onClearUnpinned={() => setOpenCards((prev) => prev.filter((c) => c.pinned))}
              onClearAll={() => {
                setOpenCards([]);
                setTrail([]);
              }}
              onJumpToDoc={navigateToDoc}
              onOpenDocInNewTab={openDocInNewTab}
              onJumpToDocAndHighlight={jumpToDocAndHighlight}
              onHighlightInDoc={highlightInDoc}
              onOpenGraph={(k) => openGraph(k)}
              onHoverEntity={handleHoverEntity}
              onHoverLeave={handleHoverLeave}
            />
          </>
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
        onClickEntity={(k, ev, fromKey) => handleReferenceClick(k, ev, { fromKey })}
        onPinEntity={(k, fromKey) => inspectEntity(k, { pin: true, fromKey })}
        onJumpToDef={navigateToDoc}
        onOpenDocInNewTab={openDocInNewTab}
        onOpenGraph={(k) => openGraph(k)}
        onCloseAll={closeAllHovers}
      />

      <CommandPalette
        index={index}
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectDoc={navigateToDoc}
        onInspectEntity={(k, opts) => inspectEntity(k, opts)}
      />

      {toastMessage && (
        <div class="toast-notice" role="status" aria-live="polite">
          <span>{toastMessage}</span>
          <button
            class="toast-close"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
