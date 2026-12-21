import { useState } from 'preact/hooks';
import type {
  AnswersSidecar,
  RenderedDocAnswers,
  RenderedQuestionItem,
} from '../../core/types.js';
import { isNewTabModifier, type ModifierEventLike } from '../interactions.js';

export interface DraftAnswerEntry {
  value: string | string[] | null;
  note: string;
}

export interface AnswersPanelProps {
  docPath: string;
  data: RenderedDocAnswers;
  draftAnswers: Record<string, DraftAnswerEntry>;
  draftSummaryNote: string;
  dirty: boolean;
  editing: boolean;
  saving: boolean;
  error: string | null;
  conflictLatest: AnswersSidecar | null;
  compact?: boolean;
  onChangeAnswer(questionId: string, value: string | string[] | null): void;
  onChangeNote(questionId: string, note: string): void;
  onChangeSummaryNote(note: string): void;
  onUseRecommended(): void;
  onSave(action: 'draft' | 'submit', forceOverwrite?: boolean): void;
  onSetEditing(editing: boolean): void;
  onReloadLatest(): void;
  onJumpToAnchor(anchor: string): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
  onClickEntity(entityKey: string, ev?: ModifierEventLike): void;
  onNavigateDoc(docPath: string, anchor?: string): void;
  onOpenDocInNewTab(docPath: string, anchor?: string): void;
}

export function isDraftQuestionAnswered(
  q: RenderedQuestionItem,
  val: string | string[] | null | undefined,
): boolean {
  if (q.type === 'multi') {
    return Array.isArray(val) && val.length > 0;
  }
  return typeof val === 'string' && val.trim().length > 0;
}

export function countDraftAnswered(
  data: RenderedDocAnswers,
  draftAnswers: Record<string, DraftAnswerEntry>,
): number {
  return data.renderedQuestions.filter((q) =>
    isDraftQuestionAnswered(q, draftAnswers[q.id]?.value),
  ).length;
}

function isRichLinkTarget(target: EventTarget | null): boolean {
  return Boolean((target as HTMLElement | null)?.closest('.refdoc-ref, a[data-doc-link]'));
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function AnswersPanel({
  data,
  draftAnswers,
  draftSummaryNote,
  dirty,
  editing,
  saving,
  error,
  conflictLatest,
  compact = false,
  onChangeAnswer,
  onChangeNote,
  onChangeSummaryNote,
  onUseRecommended,
  onSave,
  onSetEditing,
  onReloadLatest,
  onJumpToAnchor,
  onHoverEntity,
  onHoverLeave,
  onClickEntity,
  onNavigateDoc,
  onOpenDocInNewTab,
}: AnswersPanelProps) {
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(() => new Set());
  const { sidecar, renderedQuestions, writable } = data;
  const interactive = writable && editing;

  const hasRecommended = renderedQuestions.some((q) => q.default !== undefined);
  const missingRequired = renderedQuestions.filter(
    (q) => q.required !== false && !isDraftQuestionAnswered(q, draftAnswers[q.id]?.value),
  );
  const answeredCount = countDraftAnswered(data, draftAnswers);

  const toggleNoteOpen = (qid: string) => {
    setExpandedNotes((prev) => {
      const next = new Set(prev);
      if (next.has(qid)) next.delete(qid);
      else next.add(qid);
      return next;
    });
  };

  // Delegate hover & click on .refdoc-ref chips inside rendered question/option HTML
  const handleRichMouseOver = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl?.dataset.refKey) {
      onHoverEntity(refEl.dataset.refKey, refEl.getBoundingClientRect(), 0);
    }
  };

  const handleRichMouseOut = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl) onHoverLeave(0);
  };

  const handleRichMouseDown = (ev: MouseEvent) => {
    if (!ev.shiftKey) return;
    if ((ev.target as HTMLElement | null)?.closest('.refdoc-ref')) {
      ev.preventDefault();
    }
  };

  const handleRichAuxClick = (ev: MouseEvent) => {
    if (ev.button !== 1) return;
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl?.dataset.refKey) {
      ev.preventDefault();
      ev.stopPropagation();
      onClickEntity(refEl.dataset.refKey, ev);
      return;
    }
    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink?.dataset.docLink) {
      ev.preventDefault();
      ev.stopPropagation();
      onOpenDocInNewTab(docLink.dataset.docLink, docLink.dataset.docHash);
    }
  };

  const handleRichClick = (ev: MouseEvent) => {
    const refEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.refdoc-ref');
    if (refEl?.dataset.refKey) {
      ev.preventDefault();
      ev.stopPropagation();
      onClickEntity(refEl.dataset.refKey, ev);
      return;
    }
    const docLink = (ev.target as HTMLElement | null)?.closest<HTMLElement>('a[data-doc-link]');
    if (docLink?.dataset.docLink) {
      ev.preventDefault();
      ev.stopPropagation();
      if (isNewTabModifier(ev)) {
        onOpenDocInNewTab(docLink.dataset.docLink, docLink.dataset.docHash);
      } else {
        onNavigateDoc(docLink.dataset.docLink, docLink.dataset.docHash);
      }
    }
  };

  const statusLabel: Record<AnswersSidecar['status'], string> = {
    open: 'Waiting for answer',
    draft: 'Draft',
    answered: 'Answered',
    consumed: 'Consumed',
  };

  return (
    <section
      class={`answers-panel ${compact ? 'answers-panel-compact' : ''}`}
      id={compact ? undefined : 'refdoc-answers-panel'}
      aria-label="Questions and owner answers"
    >
      <div class="answers-panel-header">
        <div class="answers-panel-title-row">
          <span class={`qa-status-pill qa-status-${sidecar.status}`}>
            {statusLabel[sidecar.status]}
          </span>
          <span class="qa-progress-text">
            {answeredCount}/{renderedQuestions.length} answered
          </span>
          {dirty && <span class="qa-dirty-dot">Unsaved</span>}
        </div>

        <div class="answers-panel-actions">
          {interactive && hasRecommended && (
            <button
              type="button"
              class="mini-btn"
              onClick={onUseRecommended}
              disabled={saving}
              title="Fill all questions with their recommended default"
            >
              Use recommended
            </button>
          )}
          {writable && !editing && (
            <button
              type="button"
              class="mini-btn primary"
              onClick={() => onSetEditing(true)}
            >
              Edit answers
            </button>
          )}
          {writable && editing && (sidecar.status === 'answered' || sidecar.status === 'consumed') && (
            <button
              type="button"
              class="mini-btn"
              onClick={() => {
                onReloadLatest();
                onSetEditing(false);
              }}
              disabled={saving}
            >
              Cancel edit
            </button>
          )}
        </div>
      </div>

      {(sidecar.submittedAt || sidecar.consumedAt) && (
        <div class="qa-meta-line">
          {sidecar.submittedAt && <span>Submitted {formatShortTime(sidecar.submittedAt)}</span>}
          {sidecar.consumedAt && (
            <span>
              · Consumed {formatShortTime(sidecar.consumedAt)}
              {sidecar.consumedBy ? ` (${sidecar.consumedBy.split('/').pop()})` : ''}
            </span>
          )}
        </div>
      )}

      {!writable && (
        <div class="qa-readonly-notice">
          Read-only view. Configure <code>answers.writablePaths</code> in{' '}
          <code>refdoc.config.json</code> or pass <code>--writable</code> to submit answers here.
        </div>
      )}

      {conflictLatest && (
        <div class="qa-conflict-banner" role="alert">
          <div>
            <strong>Updated on disk</strong> (rev {conflictLatest.revision}, status{' '}
            <code>{conflictLatest.status}</code>). Your edits conflict with a newer version.
          </div>
          <div class="qa-conflict-actions">
            <button type="button" class="mini-btn" onClick={onReloadLatest} disabled={saving}>
              Reload latest
            </button>
            <button
              type="button"
              class="mini-btn"
              onClick={() => onSave('draft', true)}
              disabled={saving}
            >
              Overwrite draft
            </button>
            <button
              type="button"
              class="mini-btn primary"
              onClick={() => onSave('submit', true)}
              disabled={saving || missingRequired.length > 0}
            >
              Overwrite & Submit
            </button>
          </div>
        </div>
      )}

      {error && !conflictLatest && (
        <div class="qa-error-banner" role="alert">
          {error}
        </div>
      )}

      <div
        class="qa-question-list"
        onMouseOver={handleRichMouseOver}
        onMouseOut={handleRichMouseOut}
        onMouseDown={handleRichMouseDown}
        onClick={handleRichClick}
        onAuxClick={handleRichAuxClick}
      >
        {renderedQuestions.map((q, idx) => {
          const entry = draftAnswers[q.id] ?? { value: null, note: '' };
          const curVal = entry.value;
          const noteText = entry.note ?? '';
          const noteVisible = expandedNotes.has(q.id) || noteText.trim().length > 0;
          const qAnswered = isDraftQuestionAnswered(q, curVal);

          return (
            <div
              key={q.id}
              class={`qa-question-card ${qAnswered ? 'is-answered' : ''}`}
            >
              <div class="qa-question-head">
                <span class="qa-question-num">{idx + 1}.</span>
                <div
                  class="qa-question-prompt"
                  dangerouslySetInnerHTML={{ __html: q.promptHtml }}
                />
                {q.anchor && (
                  <button
                    type="button"
                    class="mini-btn qa-anchor-btn"
                    onClick={() => onJumpToAnchor(q.anchor!)}
                    title={`Jump to section #${q.anchor}`}
                  >
                    §
                  </button>
                )}
              </div>

              <div class="qa-question-meta">
                <code>{q.id}</code>
                {q.required === false && <span>· optional</span>}
                {q.type === 'multi' && <span>· select multiple</span>}
              </div>

              {q.contextHtml && (
                <div
                  class="qa-question-context markdown-body"
                  dangerouslySetInnerHTML={{ __html: q.contextHtml }}
                />
              )}

              {q.type === 'yesno' ? (
                <div class="qa-yesno-group" role="radiogroup" aria-label={q.prompt}>
                  {q.options.map((opt) => {
                    const selected = curVal === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={!interactive || saving}
                        class={`qa-yesno-btn qa-yesno-${opt.value} ${selected ? 'selected' : ''}`}
                        onClick={(ev) => {
                          if (isRichLinkTarget(ev.target)) return;
                          onChangeAnswer(q.id, selected ? null : opt.value);
                        }}
                      >
                        <span
                          class="qa-option-label"
                          dangerouslySetInnerHTML={{ __html: opt.labelHtml }}
                        />
                        {opt.recommended && <span class="qa-rec-pill">Rec</span>}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  class="qa-options-list"
                  role={q.type === 'multi' ? 'group' : 'radiogroup'}
                  aria-label={q.prompt}
                >
                  {q.options.map((opt) => {
                    const selected =
                      q.type === 'multi'
                        ? Array.isArray(curVal) && curVal.includes(opt.value)
                        : curVal === opt.value;

                    const toggle = (ev: MouseEvent) => {
                      if (isRichLinkTarget(ev.target) || !interactive || saving) return;
                      if (q.type === 'multi') {
                        const prevArr = Array.isArray(curVal) ? curVal : [];
                        const nextArr = selected
                          ? prevArr.filter((v) => v !== opt.value)
                          : [...prevArr, opt.value];
                        onChangeAnswer(q.id, nextArr);
                      } else {
                        onChangeAnswer(q.id, selected ? null : opt.value);
                      }
                    };

                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role={q.type === 'multi' ? 'checkbox' : 'radio'}
                        aria-checked={selected}
                        disabled={!interactive || saving}
                        class={`qa-option-card ${selected ? 'selected' : ''}`}
                        onClick={toggle}
                      >
                        <span class={`qa-option-indicator ${q.type === 'multi' ? 'is-multi' : ''}`}>
                          {selected ? (q.type === 'multi' ? '✓' : '●') : ''}
                        </span>
                        <span class="qa-option-key">{opt.value}</span>
                        <span class="qa-option-body">
                          <span class="qa-option-top">
                            <span
                              class="qa-option-label"
                              dangerouslySetInnerHTML={{ __html: opt.labelHtml }}
                            />
                            {opt.recommended && <span class="qa-rec-pill">Recommended</span>}
                          </span>
                          {opt.detailHtml && (
                            <span
                              class="qa-option-detail"
                              dangerouslySetInnerHTML={{ __html: opt.detailHtml }}
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div class="qa-note-row">
                {noteVisible ? (
                  interactive ? (
                    <textarea
                      class="qa-note-input"
                      rows={2}
                      placeholder="Optional note or caveat for this question…"
                      value={noteText}
                      disabled={saving}
                      onInput={(e) =>
                        onChangeNote(q.id, (e.target as HTMLTextAreaElement).value)
                      }
                    />
                  ) : (
                    <div class="qa-note-readonly">
                      <strong>Note:</strong> {noteText}
                    </div>
                  )
                ) : (
                  interactive && (
                    <button
                      type="button"
                      class="qa-add-note-btn"
                      onClick={() => toggleNoteOpen(q.id)}
                    >
                      + Add note
                    </button>
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>

      {(interactive || draftSummaryNote.trim().length > 0) && (
        <div class="qa-summary-box">
          <label class="qa-summary-label">Overall note (optional)</label>
          {interactive ? (
            <textarea
              class="qa-note-input"
              rows={2}
              placeholder="Any general instruction across all questions…"
              value={draftSummaryNote}
              disabled={saving}
              onInput={(e) => onChangeSummaryNote((e.target as HTMLTextAreaElement).value)}
            />
          ) : (
            <div class="qa-note-readonly">{draftSummaryNote}</div>
          )}
        </div>
      )}

      {interactive && (
        <div class="qa-footer">
          <button
            type="button"
            class="qa-btn qa-btn-secondary"
            disabled={saving}
            onClick={() => onSave('draft')}
          >
            {saving ? 'Saving…' : 'Save draft'}
          </button>
          <button
            type="button"
            class="qa-btn qa-btn-primary"
            disabled={saving || missingRequired.length > 0}
            onClick={() => onSave('submit')}
            title={
              missingRequired.length > 0
                ? `Answer ${missingRequired.length} remaining required question(s) first`
                : 'Submit answers and mark ready for the agent'
            }
          >
            {saving
              ? 'Submitting…'
              : missingRequired.length > 0
                ? `Submit (${missingRequired.length} left)`
                : sidecar.status === 'answered' || sidecar.status === 'consumed'
                  ? 'Update & resubmit'
                  : 'Submit answers'}
          </button>
        </div>
      )}
    </section>
  );
}
