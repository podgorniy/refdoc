import type { RefdocIndex, RenderedDocPayload } from '../core/types.js';
import type { ViewMode } from '../core/navigate.js';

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

export function subscribeEvents(handlers: {
  onReindexed(): void;
  onNavigate?(payload: NavigateEventPayload): void;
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
      };
      if (data.type === 'connected') handlers.onConnected?.();
      if (data.type === 'reindexed') handlers.onReindexed();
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
