import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveConfig } from '../src/core/config.js';
import { buildIndex } from '../src/core/indexer.js';

function withTempDocs(files: Record<string, string>, fn: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refdoc-autodetect-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('autodetects dashed IDs, compact global vs local IDs, bracket concepts, hierarchy, grounding, and diagnostics', () => {
  withTempDocs(
    {
      'docs/model.md': [
        '# The Model',
        '',
        '| Layer | Concept | What it is |',
        '|---|---|---|',
        '| Kernel | **`[entry]`** | Anything recorded in the graph. |',
        '| Knowledge | **`[claim]`** | A statement about an `[entry]`. |',
        '| Dynamics | **`[model]`** | An `[entry]` configuring an endpoint. |',
      ].join('\n'),
      'docs/features.md': [
        '# Features',
        '',
        '| Id | Feature | Details |',
        '|---|---|---|',
        '| F-32 | Missions | Generic process with `[model]` and `[claim]`s. |',
        '| F-38 | Consolidation | Uses `[entry]` history and F-32. |',
        '| F-99 | Unused Feature | Never cited elsewhere. |',
      ].join('\n'),
      'docs/cases.md': [
        '# Cases',
        '',
        '## F-32 Missions',
        '',
        '| Id | Case | Expected |',
        '|---|---|---|',
        '| F-32.2 | Second case | Holds with `[claim]`. |',
        '| F-32.10 | Tenth case | Holds with `[model]`. |',
        '| F-32.9 | Ninth case | Relies on F-38 and F-404. |',
      ].join('\n'),
      'docs/architecture.md': [
        '# Architecture',
        '',
        '| Milestone | Delivers |',
        '|---|---|',
        '| **M1** kernel | Core `[entry]` log |',
        '| **M2** agents | `[model]` runtime and F-32 |',
        '',
        '## M2 as built',
        'M2.2 delivers `[model]` endpoints. See `docs/model.md`.',
      ].join('\n'),
      'reviews/2026-12-14-r1.md': [
        '# Review 1',
        '',
        '- **B1 (security) — First review blocker.** Affects F-32.9.',
        '- **B2 (bug) — Second issue.** Related to B1.',
      ].join('\n'),
      'reviews/2026-12-15-r2.md': [
        '# Review 2',
        '',
        '- **B1 (privacy) — Different blocker in review 2.** Affects M2.2.',
      ].join('\n'),
      'reviews/2026-12-16-r3.md': [
        '# Review 3',
        '',
        '- **B1 (perf) — Third distinct blocker.**',
      ].join('\n'),
    },
    (dir) => {
      const cfg = resolveConfig([dir]);
      const { index } = buildIndex(cfg);

      // 1. Bracketed col-2 table definitions
      assert.ok(index.entities['[entry]']);
      assert.ok(index.entities['[claim]']);
      assert.ok(index.entities['[model]']);
      assert.equal(index.entities['[entry]'].definitions[0].docPath, 'docs/model.md');
      assert.equal(index.entities['[entry]'].definitions[0].section, 'Kernel');

      // 2. Grounding graph (outgoing & incoming)
      assert.ok(index.entities['[claim]'].outgoingKeys.includes('[entry]'));
      assert.ok(index.entities['[entry]'].incomingKeys.includes('[claim]'));
      assert.ok(index.entities['F-38'].outgoingKeys.includes('[entry]'));
      assert.ok(index.entities['F-38'].outgoingKeys.includes('F-32'));

      // 3. Hierarchy + natural numeric sorting (F-32.2 < F-32.9 < F-32.10)
      assert.equal(index.entities['F-32.9'].parentKey, 'F-32');
      assert.deepEqual(index.entities['F-32'].childKeys, ['F-32.2', 'F-32.9', 'F-32.10']);
      assert.equal(index.entities['M2.2'].parentKey, 'M2');
      assert.deepEqual(index.entities['M2'].childKeys, ['M2.2']);

      // 4. Diagnostics: F-404 dangling, F-99 orphan, F-32 multi-defined
      assert.ok(index.diagnostics.danglingKeys.includes('F-404'));
      assert.ok(index.diagnostics.orphanKeys.includes('F-99'));
      assert.ok(index.diagnostics.multiDefinedKeys.includes('F-32'));

      // 5. Global vs Document-local scoping: B1 is local per review file!
      const bCat = index.categories.find((c) => c.id === 'compact-b');
      assert.ok(bCat, 'Expected compact-b category');
      assert.equal(bCat.scope, 'local');
      assert.ok(index.entities['reviews/2026-12-14-r1.md::B1']);
      assert.ok(index.entities['reviews/2026-12-15-r2.md::B1']);
      assert.equal(index.entities['B1'], undefined);

      // 6. Document path reference (`docs/model.md` mentioned in architecture.md)
      const archDoc = index.docs['docs/architecture.md'];
      assert.ok(archDoc.referenced.some((r) => r.entityKey === 'docs/model.md'));
    },
  );
});

test('supports custom user-defined ID categories via config', () => {
  withTempDocs(
    {
      'rfcs.md': [
        '# Decisions',
        '',
        '| Id | Title |',
        '|---|---|',
        '| RFC_001 | Custom underscore ID format |',
        '| RFC_002 | Builds on RFC_001 |',
      ].join('\n'),
    },
    (dir) => {
      const cfg = resolveConfig([dir], {
        overrides: {
          categories: [
            {
              id: 'rfc',
              label: 'RFCs',
              pattern: '\\bRFC_\\d{3}\\b',
              color: '#10b981',
            },
          ],
        },
      });
      const { index } = buildIndex(cfg);
      assert.ok(index.entities['RFC_001']);
      assert.ok(index.entities['RFC_002']);
      assert.equal(index.entities['RFC_001'].categoryId, 'rfc');
      assert.ok(index.entities['RFC_002'].outgoingKeys.includes('RFC_001'));
    },
  );
});
