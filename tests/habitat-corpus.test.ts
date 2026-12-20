import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveConfig } from '../src/core/config.js';
import { buildIndex } from '../src/core/indexer.js';

const HABITAT_DOCS = '/Users/dp/Dropbox/projects/habitat2/docs';
const HABITAT_BACKSTAGE = '/Users/dp/Dropbox/projects/habitat2/backstage';

const hasHabitat = fs.existsSync(HABITAT_DOCS) && fs.existsSync(HABITAT_BACKSTAGE);

test(
  'indexes real habitat2/docs and habitat2/backstage corpus accurately',
  { skip: !hasHabitat },
  () => {
    const cfg = resolveConfig([HABITAT_DOCS, HABITAT_BACKSTAGE]);
    const { index } = buildIndex(cfg);

    assert.ok(index.stats.docCount >= 150, `Expected >= 150 docs, got ${index.stats.docCount}`);

    // Key IDs mentioned in user prompt must all be global, defined, and cross-referenced
    for (const key of ['[model]', '[entry]', 'F-32.9', 'F-38', 'S-05', 'M2.2', 'M2']) {
      const ent = index.entities[key];
      assert.ok(ent, `Expected global entity ${key}`);
      assert.equal(ent.scope, 'global', `Expected ${key} to be global`);
      assert.ok(ent.definitions.length >= 1, `Expected >=1 definition for ${key}`);
      assert.ok(ent.references.length >= 2, `Expected >=2 references for ${key}`);
    }

    // Primary definition authority checks
    assert.equal(index.entities['[model]'].definitions[0].docPath, 'docs/model.md');
    assert.equal(index.entities['F-38'].definitions[0].docPath, 'docs/features.md');
    assert.equal(index.entities['F-32.9'].definitions[0].docPath, 'docs/cases/agents.md');
    assert.equal(index.entities['S-05'].definitions[0].docPath, 'docs/features.md');
    assert.equal(index.entities['M2'].definitions[0].docPath, 'docs/architecture.md');

    // Hierarchy checks
    assert.equal(index.entities['F-32.9'].parentKey, 'F-32');
    assert.equal(index.entities['M2.2'].parentKey, 'M2');

    // False positives must NOT exist
    for (const noise of ['L393', 'L180', 'SHA-256', 'UTF-8', '[x]']) {
      assert.equal(index.entities[noise], undefined, `Noise token ${noise} must not be indexed`);
    }

    // Local scoping check: B1 must be local, not global
    assert.equal(index.entities['B1'], undefined);
    const localB1Keys = Object.keys(index.entities).filter((k) => k.endsWith('::B1'));
    assert.ok(localB1Keys.length >= 5, 'Expected document-local B1 entities across reviews');

    // Grounding check: F-38 definition cites [derivation], [agent], [run]
    assert.ok(index.entities['F-38'].outgoingKeys.includes('[derivation]'));
    assert.ok(index.entities['F-38'].outgoingKeys.includes('[agent]'));
  },
);
