import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveConfig } from '../src/core/config.js';
import { startServer } from '../src/cli/server.js';
import { buildStaticSite } from '../src/cli/build.js';

const execFileAsync = promisify(execFile);

const CLI_BIN = path.resolve(process.cwd(), 'dist', 'cli.js');

test('CLI inspect, HTTP server endpoints, and static site build work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refdoc-cli-test-'));
  const docsDir = path.join(tmpDir, 'docs');
  const outDir = path.join(tmpDir, 'site');
  fs.mkdirSync(docsDir, { recursive: true });

  fs.writeFileSync(
    path.join(docsDir, 'spec.md'),
    [
      '# Spec',
      '',
      '| Id | Description |',
      '|---|---|',
      '| REQ-1 | Must index `[term]` cleanly. |',
      '| REQ-2 | Extends REQ-1 with static export. |',
      '',
      '| Term | Meaning |',
      '|---|---|',
      '| **`[term]`** | A domain concept. |',
      '| **`[item]`** | Another concept referencing `[term]`. |',
    ].join('\n'),
    'utf8',
  );

  try {
    // 1. CLI inspect --json
    const stdout = execFileSync(process.execPath, [CLI_BIN, 'inspect', docsDir, '--json'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(stdout) as {
      stats: { docCount: number; entityCount: number };
      categories: { id: string }[];
    };
    assert.equal(parsed.stats.docCount, 1);
    assert.ok(parsed.stats.entityCount >= 4);
    assert.ok(parsed.categories.some((c) => c.id === 'dashed-req'));
    assert.ok(parsed.categories.some((c) => c.id === 'bracket'));

    // 2. Static build
    const built = buildStaticSite(resolveConfig([docsDir]), outDir);
    assert.equal(built.docCount, 1);
    assert.ok(fs.existsSync(path.join(outDir, 'index.html')));
    assert.ok(fs.existsSync(path.join(outDir, 'app.js')));
    assert.ok(fs.existsSync(path.join(outDir, 'app.css')));
    assert.ok(fs.existsSync(path.join(outDir, 'data', 'index.json')));
    assert.ok(fs.existsSync(path.join(outDir, 'data', 'manifest.json')));

    // 3. HTTP server API
    const server = await startServer(resolveConfig([docsDir]), {
      host: '127.0.0.1',
      port: 0,
      open: false,
      watch: false,
      registerInstance: false,
      initialNav: { ids: ['REQ-1'] },
    });
    try {
      assert.match(server.openUrl, /#doc=spec\.md&anchor=refdef-REQ-1&pin=REQ-1/);

      const healthRes = await fetch(`${server.url}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; app: string };
      assert.equal(health.ok, true);
      assert.equal(health.app, 'refdoc');

      const idxRes = await fetch(`${server.url}/api/index`);
      assert.equal(idxRes.status, 200);
      const idx = (await idxRes.json()) as { docOrder: string[]; entities: Record<string, unknown> };
      assert.deepEqual(idx.docOrder, ['spec.md']);
      assert.ok(idx.entities['REQ-1']);

      const docRes = await fetch(`${server.url}/api/doc?path=spec.md`);
      assert.equal(docRes.status, 200);
      const docPayload = (await docRes.json()) as { html: string };
      assert.match(docPayload.html, /data-ref-key="REQ-1"/);

      const htmlRes = await fetch(`${server.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /<div id="app"><\/div>/);

      // 4. Live remote navigation via CLI into already-running server over SSE
      const sseController = new AbortController();
      const sseRes = await fetch(`${server.url}/api/events`, { signal: sseController.signal });
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();

      // Read initial connected event
      const firstChunk = await reader.read();
      assert.match(decoder.decode(firstChunk.value), /"type":"connected"/);

      // Invoke CLI pointing at the running server's port with --id and --view
      const { stdout: navOut } = await execFileAsync(
        process.execPath,
        [CLI_BIN, '--port', String(server.port), '--id', 'REQ-2', '--view', 'graph', '--no-open'],
        { encoding: 'utf8' },
      );
      assert.match(navOut, /Navigated running refdoc/);
      assert.match(navOut, /REQ-2/);
      assert.match(navOut, /view=graph/);

      // Verify the connected SSE client received the navigate event live!
      const navChunk = await reader.read();
      const navText = decoder.decode(navChunk.value);
      assert.match(navText, /"type":"navigate"/);
      assert.match(navText, /"mode":"graph"/);
      assert.match(navText, /"focusKey":"REQ-2"/);
      assert.match(navText, /"pinKeys":\["REQ-2"\]/);

      sseController.abort();
    } finally {
      await server.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
