import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildIndex } from '../core/indexer.js';
import { ResolvedRefdocConfig } from '../core/types.js';
import { resolveWebDir } from './server.js';

export function staticDocFilename(docPath: string): string {
  const hash = crypto.createHash('sha1').update(docPath).digest('hex').slice(0, 12);
  const base = docPath.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(-40);
  return `${base}-${hash}.json`;
}

export function buildStaticSite(
  config: ResolvedRefdocConfig,
  outDir: string,
): { outDir: string; docCount: number; entityCount: number; indexTimeMs: number } {
  const absOut = path.resolve(outDir);
  const webDir = resolveWebDir();
  const result = buildIndex(config);

  fs.mkdirSync(path.join(absOut, 'data', 'docs'), { recursive: true });

  // Copy static assets and inject static-mode flag into index.html
  const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const docFileMap: Record<string, string> = {};
  for (const docPath of result.index.docOrder) {
    const filename = staticDocFilename(docPath);
    docFileMap[docPath] = `data/docs/${filename}`;
    const rawPayload = result.renderedDocs[docPath];
    const staticPayload = rawPayload.answers
      ? { ...rawPayload, answers: { ...rawPayload.answers, writable: false } }
      : rawPayload;
    fs.writeFileSync(
      path.join(absOut, 'data', 'docs', filename),
      JSON.stringify(staticPayload),
      'utf8',
    );
  }

  fs.writeFileSync(
    path.join(absOut, 'data', 'index.json'),
    JSON.stringify(result.index),
    'utf8',
  );
  fs.writeFileSync(
    path.join(absOut, 'data', 'manifest.json'),
    JSON.stringify({ docs: docFileMap }, null, 2),
    'utf8',
  );

  const staticHtml = html.replace(
    '</head>',
    `  <script>window.__REFDOC_STATIC__ = true;</script>\n</head>`,
  );
  fs.writeFileSync(path.join(absOut, 'index.html'), staticHtml, 'utf8');
  fs.copyFileSync(path.join(webDir, 'app.js'), path.join(absOut, 'app.js'));
  fs.copyFileSync(path.join(webDir, 'app.css'), path.join(absOut, 'app.css'));

  return {
    outDir: absOut,
    docCount: result.index.stats.docCount,
    entityCount: result.index.stats.entityCount,
    indexTimeMs: result.index.stats.indexTimeMs,
  };
}
