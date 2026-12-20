import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDocumentTitle,
  formatLocationLabel,
  isSameLocation,
  parseHash,
  serializeLocationHash,
  type NavLocation,
} from '../src/web/history.js';
import type { RefdocIndex } from '../src/core/types.js';

const mockIndex = {
  title: 'demo',
  categories: [
    {
      id: 'f',
      label: 'F-*',
      color: '#3b82f6',
      kind: 'dashed',
      patternSource: 'F-\\d+',
      entityCount: 2,
      scope: 'global',
    },
  ],
  entities: {
    'F-32.9': {
      key: 'F-32.9',
      displayId: 'F-32.9',
      categoryId: 'f',
      scope: 'global',
    },
  },
} as unknown as RefdocIndex;

test('parseHash and serializeLocationHash round-trip doc, anchor, raw, graph, and matrix views', () => {
  const docLoc: NavLocation = {
    mode: 'doc',
    docPath: 'docs/features.md',
    anchor: 'refdef-f-32-9',
    raw: false,
  };
  const docHash = serializeLocationHash(docLoc);
  assert.equal(docHash, '#doc=docs%2Ffeatures.md&anchor=refdef-f-32-9');
  const parsedDoc = parseHash(docHash);
  assert.equal(parsedDoc.doc, 'docs/features.md');
  assert.equal(parsedDoc.anchor, 'refdef-f-32-9');
  assert.equal(parsedDoc.mode, undefined);
  assert.equal(parsedDoc.raw, undefined);

  const rawLoc: NavLocation = {
    mode: 'doc',
    docPath: 'docs/features.md',
    raw: true,
  };
  const rawHash = serializeLocationHash(rawLoc);
  assert.equal(rawHash, '#doc=docs%2Ffeatures.md&raw=1');
  assert.equal(parseHash(rawHash).raw, true);

  const graphLoc: NavLocation = {
    mode: 'graph',
    docPath: 'docs/model.md',
    focusKey: 'F-32.9',
  };
  const graphHash = serializeLocationHash(graphLoc);
  assert.equal(graphHash, '#mode=graph&doc=docs%2Fmodel.md&focus=F-32.9');
  const parsedGraph = parseHash(graphHash);
  assert.equal(parsedGraph.mode, 'graph');
  assert.equal(parsedGraph.focus, 'F-32.9');
  assert.equal(parsedGraph.doc, 'docs/model.md');

  const matrixLoc: NavLocation = {
    mode: 'matrix',
    docPath: 'docs/model.md',
    matrixCategoryId: 'f',
  };
  const matrixHash = serializeLocationHash(matrixLoc);
  assert.equal(matrixHash, '#mode=matrix&doc=docs%2Fmodel.md&cat=f');
  assert.equal(parseHash(matrixHash).cat, 'f');
});

test('isSameLocation distinguishes anchors, raw source toggle, graph focus, and matrix category', () => {
  assert.equal(
    isSameLocation(
      { mode: 'doc', docPath: 'a.md', anchor: 'top' },
      { mode: 'doc', docPath: 'a.md' },
    ),
    true,
  );
  assert.equal(
    isSameLocation(
      { mode: 'doc', docPath: 'a.md', anchor: 'refdef-1' },
      { mode: 'doc', docPath: 'a.md' },
    ),
    false,
  );
  assert.equal(
    isSameLocation(
      { mode: 'doc', docPath: 'a.md', raw: false },
      { mode: 'doc', docPath: 'a.md', raw: true },
    ),
    false,
  );
  assert.equal(
    isSameLocation(
      { mode: 'graph', docPath: 'a.md', focusKey: 'F-32.9' },
      { mode: 'graph', docPath: 'b.md', focusKey: 'F-32.9' },
    ),
    true,
  );
  assert.equal(
    isSameLocation(
      { mode: 'graph', docPath: 'a.md', focusKey: 'F-32.9' },
      { mode: 'graph', docPath: 'a.md', focusKey: 'F-38' },
    ),
    false,
  );
  assert.equal(
    isSameLocation(
      { mode: 'matrix', docPath: 'a.md', matrixCategoryId: 'all' },
      { mode: 'matrix', docPath: 'a.md', matrixCategoryId: 'f' },
    ),
    false,
  );
});

test('formatLocationLabel and formatDocumentTitle describe every view clearly', () => {
  assert.equal(
    formatLocationLabel({ mode: 'doc', docPath: 'docs/model.md' }, mockIndex),
    'docs/model.md',
  );
  assert.equal(
    formatLocationLabel({ mode: 'doc', docPath: 'docs/model.md', raw: true }, mockIndex),
    'docs/model.md (Raw)',
  );
  assert.equal(
    formatLocationLabel({ mode: 'graph', docPath: 'docs/model.md', focusKey: 'F-32.9' }, mockIndex),
    'Graph: F-32.9',
  );
  assert.equal(
    formatLocationLabel({ mode: 'matrix', docPath: 'docs/model.md', matrixCategoryId: 'f' }, mockIndex),
    'Categories: F-*',
  );
  assert.equal(
    formatDocumentTitle({ mode: 'graph', docPath: 'docs/model.md', focusKey: 'F-32.9' }, mockIndex),
    'Graph: F-32.9 — demo — refdoc',
  );
});
