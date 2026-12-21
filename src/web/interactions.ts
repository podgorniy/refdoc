import type { EntityRecord } from '../core/types.js';
import { serializeLocationHash } from './history.js';

export type RefClickAction = 'open-source' | 'open-source-new-tab' | 'open-sidebar';

export interface ModifierEventLike {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  button?: number;
}

/**
 * Determine which reference action should run for a click / key / auxclick event.
 * - Cmd/Ctrl+Click or Middle-Click -> open source in a new tab
 * - Shift+Click -> open entity in the right sidebar
 * - Plain Click -> open source definition in the center reader
 */
export function resolveRefClickAction(ev?: ModifierEventLike): RefClickAction {
  if (!ev) return 'open-source';
  if (ev.button === 1 || ev.metaKey || ev.ctrlKey) {
    return 'open-source-new-tab';
  }
  if (ev.shiftKey) {
    return 'open-sidebar';
  }
  return 'open-source';
}

export function isNewTabModifier(ev?: ModifierEventLike): boolean {
  if (!ev) return false;
  return ev.button === 1 || Boolean(ev.metaKey || ev.ctrlKey);
}

export function buildDocTabUrl(
  docPath: string,
  anchorId: string | undefined,
  baseHref: string,
): string {
  const hash = serializeLocationHash({
    mode: 'doc',
    docPath,
    anchor: anchorId,
    raw: false,
  });
  return new URL(hash, baseHref).toString();
}

export function buildEntityTabUrl(ent: EntityRecord, baseHref: string): string {
  const primaryDef = ent.definitions[0];
  if (primaryDef) {
    return buildDocTabUrl(primaryDef.docPath, primaryDef.anchorId, baseHref);
  }
  const params = new URLSearchParams();
  params.set('pin', ent.key);
  return new URL(`#${params.toString()}`, baseHref).toString();
}

export function getModKeySymbol(): string {
  if (typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)) {
    return '⌘';
  }
  return 'Ctrl+';
}
