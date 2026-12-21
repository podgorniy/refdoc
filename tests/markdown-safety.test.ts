import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveConfig } from '../src/core/config.js';
import { buildIndex } from '../src/core/indexer.js';

function withTempDocs(files: Record<string, string>, fn: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refdoc-md-safety-'));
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

test('markdown links, reference links, checkboxes, footnotes, URLs, and code fences are never falsely tokenized', () => {
  withTempDocs(
    {
      'model.md': [
        '# Model',
        '',
        '| Concept | Meaning |',
        '|---|---|',
        '| **`[model]`** | A configured endpoint. |',
        '| **`[entry]`** | Anything recorded in the graph. |',
        '',
        '| Id | Feature |',
        '|---|---|',
        '| F-01 | Primary feature using `[model]` and `[entry]`s. |',
        '| F-02 | Secondary feature. |',
      ].join('\n'),
      'tricky.md': [
        '# Tricky Markdown',
        '',
        'A real reference to `[model]` and `[entry]`s and F-01.',
        '',
        'Inline link should stay a link: [model](https://example.com/F-01#L393-L396).',
        'Source file link with line numbers: [kernel.cljc](file:///src/kernel.cljc#L393-L396).',
        'Reference link should stay a link: [model][ext-ref].',
        '',
        '[ext-ref]: https://example.com/F-02',
        '',
        'Checkboxes:',
        '- [x] Completed task with F-02',
        '- [ ] Open task',
        '',
        'Tech constants should be ignored: SHA-256, UTF-8, ISO-8601, TLS-1.3.',
        '',
        'Code expression in inline backticks should NOT match bracketed concept: `[:visibility "owner"]` and `(call! [entry] F-01)`.',
        '',
        '```clojure',
        '; Fenced code block should NOT be tokenized',
        '(defn f [] [model] F-01 F-02)',
        '```',
      ].join('\n'),
    },
    (dir) => {
      const cfg = resolveConfig([dir]);
      const { index, renderedDocs } = buildIndex(cfg);

      // Noise tokens must NOT exist as entities
      assert.equal(index.entities['SHA-256'], undefined);
      assert.equal(index.entities['UTF-8'], undefined);
      assert.equal(index.entities['ISO-8601'], undefined);
      assert.equal(index.entities['L393'], undefined);
      assert.equal(index.entities['L396'], undefined);
      assert.equal(index.entities['[x]'], undefined);
      assert.equal(index.entities['[ ]'], undefined);
      assert.equal(index.entities['[ext-ref]'], undefined);

      // Rendered HTML of tricky.md must preserve links intact and NOT inject chips into hrefs or fenced code
      const html = renderedDocs['tricky.md'].html;

      // Real inline links stay intact with untouched URLs
      assert.match(html, /<a href="https:\/\/example\.com\/F-01#L393-L396"[^>]*>model<\/a>/);
      assert.match(html, /<a href="file:\/\/\/src\/kernel\.cljc#L393-L396">kernel\.cljc<\/a>/);
      assert.match(html, /<a href="https:\/\/example\.com\/F-02"[^>]*>model<\/a>/);

      // Real `[model]` and `[entry]`s ARE tokenized cleanly
      assert.match(html, /data-ref-key="\[model\]"/);
      assert.match(html, /data-ref-key="\[entry\]"[^>]*>\[entry\]<\/span>s/);

      // Clojure inline code snippet stays plain <code>, not a ref chip
      assert.match(html, /<code>\[:visibility &quot;owner&quot;\]<\/code>|<code>\[:visibility "owner"\]<\/code>/);

      // Fenced code block stays untouched (no refdoc-ref span inside <pre>)
      const preMatch = html.match(/<pre>[\s\S]*?<\/pre>/);
      assert.ok(preMatch, 'Expected <pre> block in HTML');
      assert.ok(!preMatch[0].includes('refdoc-ref'), 'Fenced code block must not contain refdoc-ref chips');
    },
  );
});

test('relative markdown doc links preserve hash anchors in rewritten href', () => {
  withTempDocs(
    {
      'a.md': '# Doc A\n\nSee [Model section](./b.md#details) and [plain](./b.md).\n',
      'b.md': '# Doc B\n\n## Details\n\nContent here.\n',
    },
    (dir) => {
      const cfg = resolveConfig([dir]);
      const { renderedDocs } = buildIndex(cfg);
      const html = renderedDocs['a.md'].html;
      assert.match(html, /href="#doc=b\.md(?:&amp;|&#x26;)anchor=details"/);
      assert.match(html, /href="#doc=b\.md"/);
    },
  );
});
