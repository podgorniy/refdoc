import type {
  AnswersSidecar,
  AnswerUpdateRequest,
  DocAnswersSummary,
  RefdocIndex,
  RenderedDocAnswers,
  RenderedDocPayload,
} from '../core/types.js';
import type { ViewMode } from '../core/navigate.js';

export interface AnswersUpdatedEventPayload {
  docPath: string;
  revision?: number;
  summary?: DocAnswersSummary;
}

export type SaveAnswersResult =
  | {
      ok: true;
      sidecar: AnswersSidecar;
      summary?: DocAnswersSummary;
      answers?: RenderedDocAnswers;
    }
  | {
      ok: false;
      status: number;
      code?: string;
      error: string;
      latest?: AnswersSidecar;
    };

declare global {
  interface Window {
    __REFDOC_STATIC__?: boolean;
  }
}

export interface NavigateEventPayload {
  mode: ViewMode;
  docPath?: string;
  anchorId?: string;
  pinKeys: string[];
  focusKey?: string;
}

let staticManifest: Record<string, string> | null = null;

export function isStaticMode(): boolean {
  return Boolean(window.__REFDOC_STATIC__);
}

export async function fetchIndex(): Promise<RefdocIndex> {
  if (isStaticMode()) {
    const [idxRes, manRes] = await Promise.all([
      fetch('./data/index.json'),
      fetch('./data/manifest.json'),
    ]);
    if (!idxRes.ok) throw new Error(`Failed to load static index (${idxRes.status})`);
    if (manRes.ok) {
      const m = (await manRes.json()) as { docs: Record<string, string> };
      staticManifest = m.docs;
    }
    return (await idxRes.json()) as RefdocIndex;
  }

  const res = await fetch('/api/index');
  if (!res.ok) throw new Error(`Failed to load index (${res.status})`);
  return (await res.json()) as RefdocIndex;
}

export async function fetchDoc(docPath: string): Promise<RenderedDocPayload> {
  if (isStaticMode()) {
    const target = staticManifest?.[docPath];
    if (!target) throw new Error(`Static doc not found: ${docPath}`);
    const res = await fetch(`./${target}`);
    if (!res.ok) throw new Error(`Failed to load static doc (${res.status})`);
    return (await res.json()) as RenderedDocPayload;
  }

  const res = await fetch(`/api/doc?path=${encodeURIComponent(docPath)}`);
  if (!res.ok) throw new Error(`Failed to load doc ${docPath} (${res.status})`);
  return (await res.json()) as RenderedDocPayload;
}

export async function saveAnswers(req: AnswerUpdateRequest): Promise<SaveAnswersResult> {
  if (isStaticMode()) {
    return { ok: false, status: 403, code: 'READ_ONLY', error: 'Static site is read-only.' };
  }
  try {
    const res = await fetch('/api/answers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        status: res.status,
        error: `Unexpected server response (${res.status})`,
      };
    }
    if (res.ok && data.ok === true) {
      return {
        ok: true,
        sidecar: data.sidecar as AnswersSidecar,
        summary: data.summary as DocAnswersSummary | undefined,
        answers: data.answers as RenderedDocAnswers | undefined,
      };
    }
    return {
      ok: false,
      status: res.status,
      code: typeof data.code === 'string' ? data.code : undefined,
      error: typeof data.error === 'string' ? data.error : `Save failed (${res.status})`,
      latest: data.latest as AnswersSidecar | undefined,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      error:
        err instanceof Error
          ? `Could not reach refdoc server: ${err.message}`
          : 'Could not reach refdoc server.',
    };
  }
}

export function subscribeEvents(handlers: {
  onReindexed(): void;
  onNavigate?(payload: NavigateEventPayload): void;
  onAnswersUpdated?(payload: AnswersUpdatedEventPayload): void;
  onConnected?(): void;
}): () => void {
  if (isStaticMode() || typeof EventSource === 'undefined') {
    return () => {};
  }
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data) as {
        type?: string;
        mode?: ViewMode;
        docPath?: string;
        anchorId?: string;
        pinKeys?: string[];
        focusKey?: string;
        revision?: number;
        summary?: DocAnswersSummary;
      };
      if (data.type === 'connected') handlers.onConnected?.();
      if (data.type === 'reindexed') handlers.onReindexed();
      if (data.type === 'answers-updated' && data.docPath) {
        handlers.onAnswersUpdated?.({
          docPath: data.docPath,
          revision: data.revision,
          summary: data.summary,
        });
      }
      if (data.type === 'navigate') {
        handlers.onNavigate?.({
          mode: data.mode ?? 'doc',
          docPath: data.docPath,
          anchorId: data.anchorId,
          pinKeys: Array.isArray(data.pinKeys) ? data.pinKeys : [],
          focusKey: data.focusKey,
        });
      }
    } catch {
      // ignore malformed event
    }
  };
  return () => es.close();
}
