import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefdocIndex, RenderedDocPayload } from '../../core/types.js';
import { isNewTabModifier, type ModifierEventLike } from '../interactions.js';
import { AnswersPanel, countDraftAnswered, type AnswersPanelProps } from './AnswersPanel.js';

interface DocReaderProps {
  index: RefdocIndex;
  docPayload: RenderedDocPayload | null;
  loading: boolean;
  error: string | null;
  showRaw: boolean;
  onToggleRaw(): void;
  scrollTargetAnchor?: { anchor: string; nonce: number } | null;
  onAnchorScrolled(): void;
  highlightedEntityKey?: string | null;
  onClearHighlight(): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
  onClickEntity(entityKey: string, ev?: ModifierEventLike): void;
  onInspectEntity(entityKey: string, opts?: { pin?: boolean }): void;
  onNavigateDoc(docPath: string, anchor?: string): void;
  onOpenDocInNewTab(docPath: string, anchor?: string): void;
  answersProps?: Omit<AnswersPanelProps, 'compact'> | null;
  onOpenQuestionsPane?(): void;
}

export function DocReader({
  index,
  docPayload,
  loading,
  error,
  showRaw,
  onToggleRaw,
  scrollTargetAnchor,
  onAnchorScrolled,
  highlightedEntityKey,
  onClearHighlight,
  onHoverEntity,
  onHoverLeave,
  onClickEntity,
  onInspectEntity,
  onNavigateDoc,
  onOpenDocInNewTab,
  answersProps,
  onOpenQuestionsPane,
}: DocReaderProps) {
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [highlightTotal, setHighlightTotal] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);

  // Scroll & flash target anchor when jumping to a definition or heading
  useEffect(() => {
    if (!scrollTargetAnchor || !docPayload || showRaw) return;
    const container = contentRef.current;
    if (!container) return;
    const anchor = scrollTargetAnchor.anchor;

    const timer = setTimeout(() => {
      if (anchor === 'top') {
        if (!highlightedEntityKey) {
          container.closest('.center-pane')?.scrollTo({ top: 0, behavior: 'auto' });
        }
        onAnchorScrolled();
        return;
      }
      const el =
        container.querySelector(`[id="${CSS.escape(anchor)}"]`) ??
        document.getElementById(anchor);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('refdef-flash');
        void (el as HTMLElement).offsetWidth;
        el.classList.add('refdef-flash');
      }
      onAnchorScrolled();
    }, 50);

    return () => clearTimeout(timer);
  }, [scrollTargetAnchor?.anchor, scrollTargetAnchor?.nonce, docPayload?.path, showRaw]);

  // Highlight all occurrences of highlightedEntityKey inside the rendered doc
  useEffect(() => {
    const container = contentRef.current;
    if (!container || showRaw) return;

    const prev = container.querySelectorAll('.refdoc-ref-highlight, .refdoc-ref-highlight-active');
    prev.forEach((el) => el.classList.remove('refdoc-ref-highlight', 'refdoc-ref-highlight-active'));

    if (!highlightedEntityKey) {
      setHighlightTotal(0);
      setHighlightIdx(0);
      return;
    }

    const matches = Array.from(
      container.querySelectorAll<HTMLElement>(
        `.refdoc-ref[data-ref-key="${CSS.escape(highlightedEntityKey)}"]`,
      ),
    );
    setHighlightTotal(matches.length);
    if (matches.length === 0) {
      setHighlightIdx(0);
      return;
    }

    const clamped = ((highlightIdx % matches.length) + matches.length) % matches.length;
    matches.forEach((el, i) => {
      el.classList.add('refdoc-ref-highlight');
      if (i === clamped) {
        el.classList.add('refdoc-ref-highlight-active');
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }, [highlightedEntityKey, highlightIdx, docPayload?.path, showRaw]);

  // Reset highlight index when target changes
  useEffect(() => {
    setHighlightIdx(0);
  }, [highlightedEntityKey, docPayload?.path]);

  // Event delegation for interactive .refdoc-ref chips and in-app .refdoc-doc-link links
  const handleMouseOver = (ev: MouseEvent) => {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (!target) return;
    const key = target.dataset.refKey;
    if (key) {
      onHoverEntity(key, target.getBoundingClientRect(), 0);
    }
  };

  const handleMouseOut = (ev: MouseEvent) => {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (!target) return;
    onHoverLeave(0);
  };

  const handleMouseDown = (ev: MouseEvent) => {
    if (!ev.shiftKey) return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) {
      // Prevent browser range text selection on Shift+Click
      ev.preventDefault();
    }
  };

  const handleAuxClick = (ev: MouseEvent) => {
    if (ev.button !== 1) return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) {
      ev.preventDefault();
      const key = refEl.dataset.refKey;
      if (key) onClickEntity(key, ev);
      return;
    }

    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink && docLink.dataset.docLink) {
      ev.preventDefault();
      onOpenDocInNewTab(docLink.dataset.docLink, docLink.dataset.docHash);
      return;
    }

    const anchorLink = (ev.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (anchorLink && docPayload) {
      const rawHref = anchorLink.getAttribute('href') ?? '';
      const targetAnchor = rawHref.replace(/^#/, '');
      if (targetAnchor && !/^(?:doc|mode)=/.test(targetAnchor)) {
        ev.preventDefault();
        onOpenDocInNewTab(docPayload.doc.path, targetAnchor);
      }
    }
  };

  const handleKeyDown = (ev: KeyboardEvent) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl && refEl.dataset.refKey) {
      ev.preventDefault();
      onClickEntity(refEl.dataset.refKey, ev);
    }
  };

  const handleClick = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) {
      ev.preventDefault();
      const key = refEl.dataset.refKey;
      if (key) {
        onClickEntity(key, ev);
      }
      return;
    }

    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink) {
      ev.preventDefault();
      const targetDoc = docLink.dataset.docLink;
      const targetHash = docLink.dataset.docHash;
      if (targetDoc) {
        if (isNewTabModifier(ev)) {
          onOpenDocInNewTab(targetDoc, targetHash);
        } else {
          onNavigateDoc(targetDoc, targetHash);
        }
      }
      return;
    }

    const anchorLink = (ev.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (anchorLink && docPayload) {
      const rawHref = anchorLink.getAttribute('href') ?? '';
      const targetAnchor = rawHref.replace(/^#/, '');
      if (targetAnchor && !/^(?:doc|mode)=/.test(targetAnchor)) {
        ev.preventDefault();
        if (isNewTabModifier(ev)) {
          onOpenDocInNewTab(docPayload.doc.path, targetAnchor);
        } else {
          onNavigateDoc(docPayload.doc.path, targetAnchor);
        }
      }
    }
  };

  if (loading && !docPayload) {
    return <div class="empty-state">Loading document…</div>;
  }

  if (error) {
    return <div class="empty-state" style={{ color: 'var(--danger)' }}>{error}</div>;
  }

  if (!docPayload) {
    return <div class="empty-state">Select a document from the left sidebar to begin exploring.</div>;
  }

  const { doc } = docPayload;
  const highlightedEntity = highlightedEntityKey ? index.entities[highlightedEntityKey] : null;

  return (
    <div>
      {highlightedEntity && (
        <div class="highlight-banner">
          <span>
            Highlighting <strong>{highlightedEntity.displayId}</strong>:{' '}
            {highlightTotal > 0 ? `${(highlightIdx % highlightTotal) + 1} / ${highlightTotal}` : '0 occurrences'}
          </span>
          {highlightTotal > 1 && (
            <>
              <button
                class="mini-btn"
                onClick={() => setHighlightIdx((i) => (i - 1 + highlightTotal) % highlightTotal)}
              >
                ← Prev
              </button>
              <button
                class="mini-btn"
                onClick={() => setHighlightIdx((i) => (i + 1) % highlightTotal)}
              >
                Next →
              </button>
            </>
          )}
          <button
            class="mini-btn primary"
            onClick={() => onInspectEntity(highlightedEntity.key, { pin: true })}
          >
            Inspect
          </button>
          <button
            class="mini-btn"
            style={{ marginLeft: 'auto' }}
            onClick={onClearHighlight}
          >
            Clear
          </button>
        </div>
      )}

      <div class="doc-container">
        <div class="doc-header">
          <div class="doc-path-bar">
            <span class="doc-path-chip">{doc.path}</span>
            <button
              class={`mini-btn ${showRaw ? 'primary' : ''}`}
              style={{ marginLeft: 'auto' }}
              onClick={onToggleRaw}
            >
              {showRaw ? 'Rendered' : 'Raw Markdown'}
            </button>
          </div>
          <div class="doc-meta-strip">
            <span>{doc.wordCount.toLocaleString()} words</span>
            <span>·</span>
            <span>{doc.definedKeys.length} defined IDs</span>
            <span>·</span>
            <span>{doc.referenced.length} referenced IDs</span>
            <span>·</span>
            <span>{doc.backlinks.length} backlinks</span>
          </div>
        </div>

        {answersProps && (
          <div class={`answers-banner answers-banner-${answersProps.data.sidecar.status}`}>
            <span class={`qa-status-pill qa-status-${answersProps.data.sidecar.status}`}>
              {answersProps.data.sidecar.status === 'open'
                ? 'Questions waiting'
                : answersProps.data.sidecar.status === 'draft'
                  ? 'Draft answers'
                  : answersProps.data.sidecar.status === 'answered'
                    ? 'Answered'
                    : 'Consumed'}
            </span>
            <span class="answers-banner-text">
              {countDraftAnswered(answersProps.data, answersProps.draftAnswers)}/
              {answersProps.data.summary.totalCount} answered
              {answersProps.dirty ? ' (unsaved)' : ''}
            </span>
            <div class="answers-banner-actions">
              <button
                type="button"
                class="mini-btn"
                onClick={() => {
                  document
                    .getElementById('refdoc-answers-panel')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              >
                Jump to questions ↓
              </button>
              {onOpenQuestionsPane && (
                <button type="button" class="mini-btn primary" onClick={onOpenQuestionsPane}>
                  Side panel ◨
                </button>
              )}
            </div>
          </div>
        )}

        {showRaw ? (
          <pre class="raw-markdown">{docPayload.rawMarkdown}</pre>
        ) : (
          <div
            ref={contentRef}
            class="markdown-body"
            onMouseOver={handleMouseOver}
            onMouseOut={handleMouseOut}
            onMouseDown={handleMouseDown}
            onClick={handleClick}
            onAuxClick={handleAuxClick}
            onKeyDown={handleKeyDown}
            dangerouslySetInnerHTML={{ __html: docPayload.html }}
          />
        )}

        {answersProps && <AnswersPanel {...answersProps} compact={false} />}
      </div>
    </div>
  );
}
