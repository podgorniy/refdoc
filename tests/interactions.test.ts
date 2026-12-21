import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDocTabUrl,
  buildEntityTabUrl,
  isNewTabModifier,
  resolveRefClickAction,
} from '../src/web/interactions.js';
import type { EntityRecord } from '../src/core/types.js';

test('resolveRefClickAction maps plain click, Cmd/Ctrl+click, middle-click, and Shift+click', () => {
  assert.equal(resolveRefClickAction(), 'open-source');
  assert.equal(resolveRefClickAction({}), 'open-source');
  assert.equal(resolveRefClickAction({ metaKey: true }), 'open-source-new-tab');
  assert.equal(resolveRefClickAction({ ctrlKey: true }), 'open-source-new-tab');
  assert.equal(resolveRefClickAction({ button: 1 }), 'open-source-new-tab');
  assert.equal(resolveRefClickAction({ shiftKey: true }), 'open-sidebar');
  // Cmd/Ctrl takes precedence over Shift when both are pressed
  assert.equal(resolveRefClickAction({ metaKey: true, shiftKey: true }), 'open-source-new-tab');
});

test('isNewTabModifier detects Cmd, Ctrl, and middle-click', () => {
  assert.equal(isNewTabModifier(), false);
  assert.equal(isNewTabModifier({ shiftKey: true }), false);
  assert.equal(isNewTabModifier({ metaKey: true }), true);
  assert.equal(isNewTabModifier({ ctrlKey: true }), true);
  assert.equal(isNewTabModifier({ button: 1 }), true);
});

test('buildDocTabUrl and buildEntityTabUrl produce valid hash URLs for defined and undefined entities', () => {
  const base = 'http://localhost:4173/#doc=README.md';
  assert.equal(
    buildDocTabUrl('docs/features.md', 'refdef-f-32-9', base),
    'http://localhost:4173/#doc=docs%2Ffeatures.md&anchor=refdef-f-32-9',
  );
  assert.equal(
    buildDocTabUrl('docs/features.md', undefined, base),
    'http://localhost:4173/#doc=docs%2Ffeatures.md',
  );

  const definedEnt = {
    key: 'F-32.9',
    displayId: 'F-32.9',
    definitions: [
      {
        docPath: 'docs/features.md',
        anchorId: 'refdef-f-32-9',
      },
    ],
  } as unknown as EntityRecord;

  assert.equal(
    buildEntityTabUrl(definedEnt, base),
    'http://localhost:4173/#doc=docs%2Ffeatures.md&anchor=refdef-f-32-9',
  );

  const danglingEnt = {
    key: 'F-999',
    displayId: 'F-999',
    definitions: [],
  } as unknown as EntityRecord;

  assert.equal(
    buildEntityTabUrl(danglingEnt, base),
    'http://localhost:4173/#pin=F-999',
  );
});
