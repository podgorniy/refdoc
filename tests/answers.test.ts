import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveConfig } from '../src/core/config.js';
import { buildIndex } from '../src/core/indexer.js';
import {
  applyAnswerUpdate,
  isPathWritable,
  loadAnswersSidecar,
  RevisionConflictError,
  AnswerValidationError,
} from '../src/core/answers.js';
import { startServer } from '../src/cli/server.js';
import { buildStaticSite, staticDocFilename } from '../src/cli/build.js';

function makeTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refdoc-answers-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

const SAMPLE_SIDECAR = {
  version: 1,
  doc: 'report.md',
  title: 'Ops Report',
  status: 'open',
  revision: 1,
  createdAt: '2026-12-21T18:00:00Z',
  updatedAt: '2026-12-21T18:00:00Z',
  submittedAt: null,
  consumedAt: null,
  consumedBy: null,
  summaryNote: '',
  questions: [
    {
      id: 'stop-ctr',
      prompt: 'Stop idle containers for `[model]` (F-01)?',
      type: 'yesno',
      default: 'yes',
    },
    {
      id: 'plan-choice',
      prompt: 'Choose rollout for F-01',
      type: 'choice',
      default: 'A',
      options: [
        { value: 'A', label: 'Fast pass with `[model]`', detail: 'Low cost', recommended: true },
        { value: 'B', label: 'Defer', detail: 'Zero cost' },
      ],
    },
    {
      id: 'tags',
      prompt: 'Optional tags',
      type: 'multi',
      required: false,
      options: [
        { value: 'p1', label: 'File P1s' },
        { value: 'docs', label: 'Update docs' },
      ],
    },
  ],
  answers: {},
};

test('sidecar discovery, yesno synthesis, cross-ref HTML rendering, and validation', () => {
  const dir = makeTempProject({
    'docs/model.md':
      '# Model\n\n| Term | Def |\n|---|---|\n| **`[model]`** | A model. |\n| **`[entry]`** | An entry. |\n| **F-01** | Feature one. |\n',
    'open/report.md': '# Ops Report\n\nSee F-01 and `[model]`.\n',
    'open/report.answers.json': JSON.stringify(SAMPLE_SIDECAR, null, 2),
  });
  try {
    const cfg = resolveConfig([path.join(dir, 'docs'), path.join(dir, 'open')], {
      overrides: { answers: { enabled: true, writablePaths: ['open/'] } },
    });
    const res = buildIndex(cfg);

    assert.equal(isPathWritable('open/report.md', cfg.answers.writablePaths), true);
    assert.equal(isPathWritable('docs/model.md', cfg.answers.writablePaths), false);

    const doc = res.index.docs['open/report.md'];
    assert.ok(doc?.answersSummary);
    assert.equal(doc.answersSummary.status, 'open');
    assert.equal(doc.answersSummary.totalCount, 3);
    assert.equal(doc.answersSummary.requiredCount, 2);
    assert.equal(doc.answersSummary.answeredCount, 0);

    const rendered = res.renderedDocs['open/report.md'].answers;
    assert.ok(rendered);
    assert.equal(rendered.writable, true);
    assert.equal(rendered.renderedQuestions[0].options.length, 2);
    assert.equal(rendered.renderedQuestions[0].options[0].recommended, true);
    assert.match(rendered.renderedQuestions[0].promptHtml, /data-ref-key="\[model\]"/);
    assert.match(rendered.renderedQuestions[0].promptHtml, /data-ref-key="F-01"/);
    assert.match(rendered.renderedQuestions[1].options[0].labelHtml, /data-ref-key="\[model\]"/);

    // Partial draft works
    const draft = applyAnswerUpdate(rendered.sidecar, {
      path: 'open/report.md',
      action: 'draft',
      expectedRevision: 1,
      answers: { 'stop-ctr': { value: 'yes', note: 'keep warm' } },
    });
    assert.equal(draft.status, 'draft');
    assert.equal(draft.revision, 2);

    // Incomplete submit throws AnswerValidationError
    assert.throws(
      () =>
        applyAnswerUpdate(draft, {
          path: 'open/report.md',
          action: 'submit',
          expectedRevision: 2,
        }),
      AnswerValidationError,
    );

    // Stale revision throws RevisionConflictError
    assert.throws(
      () =>
        applyAnswerUpdate(draft, {
          path: 'open/report.md',
          action: 'draft',
          expectedRevision: 1,
        }),
      RevisionConflictError,
    );

    // Full submit transitions to answered
    const submitted = applyAnswerUpdate(draft, {
      path: 'open/report.md',
      action: 'submit',
      expectedRevision: 2,
      answers: {
        'plan-choice': { value: 'A', note: '' },
        tags: { value: ['p1', 'docs'], note: '' },
      },
      summaryNote: 'Ship it',
    });
    assert.equal(submitted.status, 'answered');
    assert.equal(submitted.revision, 3);
    assert.ok(submitted.submittedAt);
    assert.equal(submitted.summaryNote, 'Ship it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP /api/answers enforces writablePaths, CSRF origin, optimistic revision, and persists atomically', async () => {
  const dir = makeTempProject({
    'docs/spec.md': '# Spec\n\nBody.\n',
    'docs/spec.answers.json': JSON.stringify({ ...SAMPLE_SIDECAR, doc: 'spec.md' }, null, 2),
    'open/report.md': '# Report\n\nBody.\n',
    'open/report.answers.json': JSON.stringify(SAMPLE_SIDECAR, null, 2),
  });
  const fakeWebDir = path.join(dir, 'web');
  fs.mkdirSync(fakeWebDir, { recursive: true });
  fs.writeFileSync(path.join(fakeWebDir, 'index.html'), '<html><head></head><body></body></html>');
  fs.writeFileSync(path.join(fakeWebDir, 'app.js'), '');
  fs.writeFileSync(path.join(fakeWebDir, 'app.css'), '');

  const cfg = resolveConfig([path.join(dir, 'docs'), path.join(dir, 'open')], {
    overrides: { answers: { enabled: true, writablePaths: ['open/'] } },
  });

  const srv = await startServer(cfg, {
    host: '127.0.0.1',
    port: 4931,
    open: false,
    watch: false,
    webDir: fakeWebDir,
    registerInstance: false,
  });

  try {
    // GET /api/answers works
    const getRes = await fetch(`${srv.url}/api/answers?path=${encodeURIComponent('open/report.md')}`);
    assert.equal(getRes.status, 200);
    const getData = (await getRes.json()) as { ok: boolean; writable: boolean; sidecar: { revision: number } };
    assert.equal(getData.ok, true);
    assert.equal(getData.writable, true);
    assert.equal(getData.sidecar.revision, 1);

    // Cross-origin POST is rejected with 403
    const csrfRes = await fetch(`${srv.url}/api/answers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ path: 'open/report.md', action: 'draft', expectedRevision: 1 }),
    });
    assert.equal(csrfRes.status, 403);

    // Read-only path (docs/spec.md) is rejected with 403
    const roRes = await fetch(`${srv.url}/api/answers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url },
      body: JSON.stringify({
        path: 'docs/spec.md',
        action: 'draft',
        expectedRevision: 1,
        answers: { 'stop-ctr': { value: 'yes', note: '' } },
      }),
    });
    assert.equal(roRes.status, 403);

    // Valid submit succeeds and writes to disk without modifying report.md
    const mdBefore = fs.readFileSync(path.join(dir, 'open/report.md'), 'utf8');
    const subRes = await fetch(`${srv.url}/api/answers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url },
      body: JSON.stringify({
        path: 'open/report.md',
        action: 'submit',
        expectedRevision: 1,
        answers: {
          'stop-ctr': { value: 'yes', note: 'done' },
          'plan-choice': { value: 'A', note: '' },
        },
        summaryNote: 'Go ahead',
      }),
    });
    assert.equal(subRes.status, 200);
    const subData = (await subRes.json()) as { ok: boolean; sidecar: { status: string; revision: number } };
    assert.equal(subData.ok, true);
    assert.equal(subData.sidecar.status, 'answered');
    assert.equal(subData.sidecar.revision, 2);

    // Markdown file stayed strictly read-only
    assert.equal(fs.readFileSync(path.join(dir, 'open/report.md'), 'utf8'), mdBefore);

    // Disk sidecar matches
    const onDisk = loadAnswersSidecar(path.join(dir, 'open/report.md'));
    assert.equal(onDisk?.status, 'answered');
    assert.equal(onDisk?.answers['stop-ctr']?.value, 'yes');
    assert.equal(onDisk?.answers['stop-ctr']?.note, 'done');

    // Stale revision returns 409 Conflict with latest sidecar
    const conflictRes = await fetch(`${srv.url}/api/answers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.url },
      body: JSON.stringify({
        path: 'open/report.md',
        action: 'draft',
        expectedRevision: 1,
        answers: { 'stop-ctr': { value: 'no', note: '' } },
      }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictData = (await conflictRes.json()) as { code: string; latest: { revision: number } };
    assert.equal(conflictData.code, 'CONFLICT');
    assert.equal(conflictData.latest.revision, 2);

    // Static build forces writable: false
    const staticOut = path.join(dir, 'static-site');
    buildStaticSite(cfg, staticOut);
    const staticDocFile = path.join(staticOut, 'data', 'docs', staticDocFilename('open/report.md'));
    const staticDoc = JSON.parse(fs.readFileSync(staticDocFile, 'utf8')) as {
      answers?: { writable: boolean; sidecar: { status: string } };
    };
    assert.equal(staticDoc.answers?.writable, false);
    assert.equal(staticDoc.answers?.sidecar.status, 'answered');

    // Newly written doc after server start is found immediately via POST /api/navigate (even with watch: false)
    fs.writeFileSync(path.join(dir, 'open/late-decision.md'), '# Late Decision\n\nBody.\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'open/late-decision.answers.json'),
      JSON.stringify({ ...SAMPLE_SIDECAR, doc: 'late-decision.md', title: 'Late Decision' }, null, 2),
      'utf8',
    );
    const navRes = await fetch(`${srv.url}/api/navigate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc: 'open/late-decision.md' }),
    });
    assert.equal(navRes.status, 200);
    const navData = (await navRes.json()) as {
      ok: boolean;
      target: { docPath?: string; warnings: string[] };
    };
    assert.equal(navData.ok, true);
    assert.equal(navData.target.docPath, 'open/late-decision.md');
    assert.equal(navData.target.warnings.length, 0);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('configDir-relative writablePaths and boolean yesno default normalization', () => {
  const dir = makeTempProject({
    'refdoc.config.json': JSON.stringify(
      {
        answers: {
          enabled: true,
          writablePaths: ['backstage/open/'],
        },
      },
      null,
      2,
    ),
    'backstage/open/dec.md': '# Decision\n\nBody.\n',
    'backstage/open/dec.answers.json': JSON.stringify(
      {
        ...SAMPLE_SIDECAR,
        doc: 'dec.md',
        questions: [
          {
            id: 'approve',
            prompt: 'Approve spend?',
            type: 'yesno',
            default: true,
          },
        ],
      },
      null,
      2,
    ),
  });
  try {
    // Single-subdirectory invocation shifts relPath to "open/dec.md", yet configDir-relative match still makes it writable
    const cfg = resolveConfig([path.join(dir, 'backstage')], { cwd: dir });
    const res = buildIndex(cfg);
    const ans = res.renderedDocs['open/dec.md']?.answers;
    assert.ok(ans);
    assert.equal(ans.writable, true);
    assert.equal(ans.renderedQuestions[0].default, 'yes');
    assert.equal(ans.renderedQuestions[0].options[0].recommended, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
