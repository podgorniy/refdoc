import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const buildTests = process.argv.includes('--tests');

fs.mkdirSync(path.join(root, 'dist', 'web'), { recursive: true });

// 1. Bundle CLI (Node ESM, externalize runtime markdown dependencies so node_modules handles them cleanly)
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'cli', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  outfile: path.join(root, 'dist', 'cli.js'),
  banner: {
    js: '#!/usr/bin/env node\n',
  },
  packages: 'external',
  sourcemap: false,
  logLevel: 'info',
});

fs.chmodSync(path.join(root, 'dist', 'cli.js'), 0o755);

// 2. Bundle Web SPA (Browser ESM, Preact bundled inside so zero runtime browser deps)
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'web', 'main.tsx')],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  outfile: path.join(root, 'dist', 'web', 'app.js'),
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: true,
  sourcemap: false,
  logLevel: 'info',
});

// Copy web static files (index.html, styles.css)
fs.copyFileSync(
  path.join(root, 'src', 'web', 'index.html'),
  path.join(root, 'dist', 'web', 'index.html'),
);
fs.copyFileSync(
  path.join(root, 'src', 'web', 'styles.css'),
  path.join(root, 'dist', 'web', 'app.css'),
);

// 3. Optionally build test files for node --test
if (buildTests) {
  const testDir = path.join(root, 'tests');
  const outTestDir = path.join(root, 'dist-test');
  fs.mkdirSync(outTestDir, { recursive: true });
  if (fs.existsSync(testDir)) {
    const entries = fs
      .readdirSync(testDir)
      .filter((f) => f.endsWith('.test.ts'))
      .map((f) => path.join(testDir, f));
    if (entries.length > 0) {
      await esbuild.build({
        entryPoints: entries,
        bundle: true,
        platform: 'node',
        target: 'node18',
        format: 'esm',
        outdir: outTestDir,
        packages: 'external',
        logLevel: 'info',
      });
    }
  }
}
