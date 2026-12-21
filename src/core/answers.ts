import fs from 'node:fs';
import path from 'node:path';
import {
  AnswersSidecar,
  AnswerStatus,
  AnswerUpdateRequest,
  DocAnswersSummary,
  QuestionAnswer,
  QuestionItem,
  QuestionOption,
  QuestionType,
  RenderedDocAnswers,
  RenderedQuestionItem,
} from './types.js';
import { renderMarkdownToHtml, RenderOptions } from './renderer.js';
import { normalizePosixPath } from './utils.js';

const MD_EXT_RE = /\.(md|mdx|markdown)$/i;
const ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
const VALID_TYPES = new Set<QuestionType>(['yesno', 'choice', 'multi']);
const VALID_STATUSES = new Set<AnswerStatus>(['open', 'draft', 'answered', 'consumed']);

export class RevisionConflictError extends Error {
  readonly code = 'CONFLICT';
  readonly expectedRevision: number;
  readonly actualRevision: number;
  readonly latest: AnswersSidecar;

  constructor(expectedRevision: number, latest: AnswersSidecar) {
    super(`Revision conflict: expected ${expectedRevision}, found ${latest.revision}`);
    this.name = 'RevisionConflictError';
    this.expectedRevision = expectedRevision;
    this.actualRevision = latest.revision;
    this.latest = latest;
  }
}

export class AnswerValidationError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(message: string, code = 'INVALID_ANSWER', details?: Record<string, unknown>) {
    super(message);
    this.name = 'AnswerValidationError';
    this.code = code;
    this.details = details;
  }
}

export function sidecarPathForDoc(absDocPath: string): string {
  if (MD_EXT_RE.test(absDocPath)) {
    return absDocPath.replace(MD_EXT_RE, '.answers.json');
  }
  return `${absDocPath}.answers.json`;
}

function matchesWritablePrefix(candidateRel: string, writablePaths: string[]): boolean {
  const cleanRel = normalizePosixPath(candidateRel).replace(/^\.\//, '');
  if (!cleanRel || cleanRel.startsWith('..')) return false;
  for (const rawPrefix of writablePaths) {
    const prefix = normalizePosixPath(rawPrefix).replace(/^\.\//, '').replace(/\/+$/, '');
    if (!prefix || prefix === '.') return true;
    if (cleanRel === prefix || cleanRel.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

export function isPathWritable(
  relPath: string,
  writablePaths: string[],
  absDocPath?: string,
  configDir?: string,
): boolean {
  if (!writablePaths || writablePaths.length === 0) return false;
  if (matchesWritablePrefix(relPath, writablePaths)) return true;
  if (absDocPath && configDir) {
    const relFromConfig = path.relative(configDir, absDocPath);
    if (relFromConfig && !path.isAbsolute(relFromConfig) && !relFromConfig.startsWith('..')) {
      return matchesWritablePrefix(relFromConfig, writablePaths);
    }
  }
  return false;
}

function normalizeOption(raw: unknown): QuestionOption | null {
  if (typeof raw === 'string' && raw.trim()) {
    const v = raw.trim();
    return { value: v, label: v };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const value = typeof obj.value === 'string' ? obj.value.trim() : String(obj.value ?? '').trim();
  if (!value) return null;
  const label =
    typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : value;
  const detail =
    typeof obj.detail === 'string' && obj.detail.trim() ? obj.detail.trim() : undefined;
  const recommended = Boolean(obj.recommended);
  return {
    value,
    label,
    ...(detail ? { detail } : {}),
    ...(recommended ? { recommended: true } : {}),
  };
}

export function normalizeQuestion(raw: unknown): QuestionItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
  const rawType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : 'yesno';
  if (!ID_RE.test(id) || !prompt || !VALID_TYPES.has(rawType as QuestionType)) {
    return null;
  }
  const type = rawType as QuestionType;
  const required = obj.required === undefined ? true : Boolean(obj.required);
  const context =
    typeof obj.context === 'string' && obj.context.trim() ? obj.context.trim() : undefined;
  const anchor =
    typeof obj.anchor === 'string' && obj.anchor.trim() ? obj.anchor.trim() : undefined;

  let options: QuestionOption[];
  if (type === 'yesno' && (!Array.isArray(obj.options) || obj.options.length === 0)) {
    options = [
      { value: 'yes', label: 'Yes' },
      { value: 'no', label: 'No' },
    ];
  } else if (Array.isArray(obj.options)) {
    const parsedOpts: QuestionOption[] = [];
    const seen = new Set<string>();
    for (const o of obj.options) {
      const norm = normalizeOption(o);
      if (!norm || seen.has(norm.value)) return null;
      seen.add(norm.value);
      parsedOpts.push(norm);
    }
    if (parsedOpts.length === 0) return null;
    options = parsedOpts;
  } else {
    return null;
  }

  const optValues = new Set(options.map((o) => o.value));
  if (type === 'yesno' && !(optValues.size === 2 && optValues.has('yes') && optValues.has('no'))) {
    return null;
  }

  let defaultVal: string | string[] | undefined;
  if (obj.default !== undefined && obj.default !== null) {
    if (type === 'multi') {
      const arr = Array.isArray(obj.default) ? obj.default.map(String) : [String(obj.default)];
      if (arr.every((v) => optValues.has(v))) {
        defaultVal = [...new Set(arr)];
      }
    } else {
      let v = type === 'yesno' ? String(obj.default).trim().toLowerCase() : String(obj.default).trim();
      if (type === 'yesno') {
        if (v === 'true' || v === 'y' || v === '1') v = 'yes';
        else if (v === 'false' || v === 'n' || v === '0') v = 'no';
      }
      if (optValues.has(v)) {
        defaultVal = v;
      }
    }
  } else {
    const recs = options.filter((o) => o.recommended).map((o) => o.value);
    if (recs.length > 0) {
      defaultVal = type === 'multi' ? recs : recs[0];
    }
  }

  options = options.map((o) => {
    const isRec =
      Boolean(o.recommended) ||
      (type === 'multi'
        ? Array.isArray(defaultVal) && defaultVal.includes(o.value)
        : defaultVal === o.value);
    return isRec ? { ...o, recommended: true } : o;
  });

  return {
    id,
    prompt,
    type,
    required,
    options,
    ...(context ? { context } : {}),
    ...(anchor ? { anchor } : {}),
    ...(defaultVal !== undefined ? { default: defaultVal } : {}),
  };
}

export function loadAnswersSidecar(absDocPath: string): AnswersSidecar | null {
  const scPath = sidecarPathForDoc(absDocPath);
  if (!fs.existsSync(scPath)) return null;
  try {
    const stat = fs.statSync(scPath);
    if (!stat.isFile()) return null;
    const raw = JSON.parse(fs.readFileSync(scPath, 'utf8')) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.version !== 1 || !Array.isArray(raw.questions)) return null;

    const questions: QuestionItem[] = [];
    const seenIds = new Set<string>();
    for (const q of raw.questions) {
      const norm = normalizeQuestion(q);
      if (!norm || seenIds.has(norm.id)) return null;
      seenIds.add(norm.id);
      questions.push(norm);
    }
    if (questions.length === 0) return null;

    const status: AnswerStatus =
      typeof raw.status === 'string' && VALID_STATUSES.has(raw.status as AnswerStatus)
        ? (raw.status as AnswerStatus)
        : 'open';

    const answers: Record<string, QuestionAnswer> = {};
    if (raw.answers && typeof raw.answers === 'object' && !Array.isArray(raw.answers)) {
      for (const [k, v] of Object.entries(raw.answers as Record<string, unknown>)) {
        if (!seenIds.has(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
        const a = v as Record<string, unknown>;
        const value =
          typeof a.value === 'string' || Array.isArray(a.value)
            ? (a.value as string | string[])
            : null;
        answers[k] = {
          value,
          note: typeof a.note === 'string' ? a.note : '',
          ...(typeof a.answeredAt === 'string' ? { answeredAt: a.answeredAt } : {}),
        };
      }
    }

    const now = new Date().toISOString();
    return {
      version: 1,
      doc: typeof raw.doc === 'string' && raw.doc ? raw.doc : path.basename(absDocPath),
      title: typeof raw.title === 'string' && raw.title ? raw.title : path.basename(absDocPath),
      status,
      revision: typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? raw.revision : 1,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
      submittedAt: typeof raw.submittedAt === 'string' ? raw.submittedAt : null,
      consumedAt: typeof raw.consumedAt === 'string' ? raw.consumedAt : null,
      consumedBy: typeof raw.consumedBy === 'string' ? raw.consumedBy : null,
      summaryNote: typeof raw.summaryNote === 'string' ? raw.summaryNote : '',
      questions,
      answers,
    };
  } catch (err) {
    console.warn(
      `[refdoc] Warning: ignoring malformed answers sidecar ${scPath}:`,
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}

export function isAnsweredValue(q: QuestionItem, val: unknown): boolean {
  if (q.type === 'multi') {
    return Array.isArray(val) && val.length > 0;
  }
  return typeof val === 'string' && val.trim().length > 0;
}

export function computeAnswersSummary(sidecar: AnswersSidecar): DocAnswersSummary {
  const reqQuestions = sidecar.questions.filter((q) => q.required !== false);
  let answeredCount = 0;
  let requiredAnsweredCount = 0;

  for (const q of sidecar.questions) {
    const a = sidecar.answers[q.id];
    if (a && isAnsweredValue(q, a.value)) {
      answeredCount++;
      if (q.required !== false) requiredAnsweredCount++;
    }
  }

  return {
    status: sidecar.status,
    revision: sidecar.revision,
    totalCount: sidecar.questions.length,
    requiredCount: reqQuestions.length,
    answeredCount,
    requiredAnsweredCount,
    submittedAt: sidecar.submittedAt,
    consumedAt: sidecar.consumedAt,
    consumedBy: sidecar.consumedBy,
  };
}

function stripOuterParagraph(html: string): string {
  const trimmed = html.trim();
  const match = /^<p>([\s\S]*)<\/p>$/i.exec(trimmed);
  if (match && !match[1].includes('</p>')) {
    return match[1];
  }
  return trimmed;
}

export function renderDocAnswers(
  sidecar: AnswersSidecar,
  writable: boolean,
  renderOpts: RenderOptions,
): RenderedDocAnswers {
  const renderedQuestions: RenderedQuestionItem[] = sidecar.questions.map((q) => ({
    ...q,
    promptHtml: stripOuterParagraph(renderMarkdownToHtml(q.prompt, renderOpts)),
    contextHtml: q.context ? renderMarkdownToHtml(q.context, renderOpts) : undefined,
    options: q.options.map((o) => ({
      ...o,
      labelHtml: stripOuterParagraph(renderMarkdownToHtml(o.label, renderOpts)),
      detailHtml: o.detail ? stripOuterParagraph(renderMarkdownToHtml(o.detail, renderOpts)) : undefined,
    })),
  }));

  return {
    sidecar,
    renderedQuestions,
    summary: computeAnswersSummary(sidecar),
    writable,
  };
}

function validateAnswerValue(q: QuestionItem, rawVal: unknown): string | string[] | null {
  if (rawVal === null || rawVal === undefined) return null;
  const optValues = new Set(q.options.map((o) => o.value));

  if (q.type === 'yesno') {
    if (typeof rawVal !== 'string') {
      throw new AnswerValidationError(`Question "${q.id}" expects "yes" or "no".`);
    }
    const v = rawVal.trim().toLowerCase();
    if (!v) return null;
    if (v !== 'yes' && v !== 'no') {
      throw new AnswerValidationError(`Question "${q.id}" expects "yes" or "no", got "${rawVal}".`);
    }
    return v;
  }

  if (q.type === 'choice') {
    if (typeof rawVal !== 'string') {
      throw new AnswerValidationError(`Question "${q.id}" expects a string option value.`);
    }
    const v = rawVal.trim();
    if (!v) return null;
    if (!optValues.has(v)) {
      throw new AnswerValidationError(
        `Invalid option "${v}" for question "${q.id}". Expected one of: ${[...optValues].join(', ')}.`,
      );
    }
    return v;
  }

  // multi
  if (!Array.isArray(rawVal)) {
    throw new AnswerValidationError(`Question "${q.id}" expects an array of option values.`);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawVal) {
    if (typeof item !== 'string') {
      throw new AnswerValidationError(`Question "${q.id}" options must be strings.`);
    }
    const v = item.trim();
    if (!v) continue;
    if (!optValues.has(v)) {
      throw new AnswerValidationError(
        `Invalid option "${v}" for question "${q.id}". Expected subset of: ${[...optValues].join(', ')}.`,
      );
    }
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

export function applyAnswerUpdate(
  sidecar: AnswersSidecar,
  req: AnswerUpdateRequest,
): AnswersSidecar {
  if (
    typeof req.expectedRevision === 'number' &&
    req.expectedRevision !== sidecar.revision
  ) {
    throw new RevisionConflictError(req.expectedRevision, sidecar);
  }

  if (req.action !== 'draft' && req.action !== 'submit') {
    throw new AnswerValidationError(`Unsupported action "${String(req.action)}".`, 'BAD_ACTION');
  }

  const qById = new Map(sidecar.questions.map((q) => [q.id, q]));
  const incomingAnswers = req.answers ?? {};
  for (const key of Object.keys(incomingAnswers)) {
    if (!qById.has(key)) {
      throw new AnswerValidationError(`Unknown question id "${key}".`, 'UNKNOWN_QUESTION');
    }
  }

  const now = new Date().toISOString();
  const nextAnswers: Record<string, QuestionAnswer> = {};

  for (const q of sidecar.questions) {
    const prev = sidecar.answers[q.id];
    const hasIncoming = Object.prototype.hasOwnProperty.call(incomingAnswers, q.id);
    const inc = hasIncoming ? incomingAnswers[q.id] : undefined;

    const val = hasIncoming
      ? validateAnswerValue(q, inc?.value)
      : prev
        ? prev.value
        : null;
    const note = hasIncoming
      ? typeof inc?.note === 'string'
        ? inc.note
        : ''
      : prev?.note ?? '';

    const hasVal = isAnsweredValue(q, val);
    if (hasVal || note.trim().length > 0) {
      const sameVal =
        prev !== undefined && JSON.stringify(prev.value) === JSON.stringify(val);
      nextAnswers[q.id] = {
        value: val,
        note,
        ...(hasVal ? { answeredAt: sameVal && prev?.answeredAt ? prev.answeredAt : now } : {}),
      };
    }
  }

  const missingRequired = sidecar.questions
    .filter((q) => q.required !== false && !isAnsweredValue(q, nextAnswers[q.id]?.value))
    .map((q) => q.id);

  if (req.action === 'submit' && missingRequired.length > 0) {
    throw new AnswerValidationError(
      `Cannot submit; unanswered required question(s): ${missingRequired.join(', ')}.`,
      'INCOMPLETE',
      { missing: missingRequired },
    );
  }

  const nextSummaryNote =
    typeof req.summaryNote === 'string' ? req.summaryNote : sidecar.summaryNote;
  const hasAnyContent =
    Object.keys(nextAnswers).length > 0 || nextSummaryNote.trim().length > 0;

  const nextStatus: AnswerStatus =
    req.action === 'submit' ? 'answered' : hasAnyContent ? 'draft' : 'open';

  return {
    ...sidecar,
    status: nextStatus,
    revision: sidecar.revision + 1,
    updatedAt: now,
    submittedAt: nextStatus === 'answered' ? now : null,
    consumedAt: null,
    consumedBy: null,
    summaryNote: nextSummaryNote,
    answers: nextAnswers,
  };
}

export function writeAnswersSidecarAtomic(
  absSidecarPath: string,
  sidecar: AnswersSidecar,
): void {
  const dir = path.dirname(absSidecarPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${absSidecarPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmpPath, JSON.stringify(sidecar, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, absSidecarPath);
}
