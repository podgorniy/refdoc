import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig } from '../core/config.js';
import { buildIndex } from '../core/indexer.js';
import { startServer } from './server.js';
import { buildStaticSite } from './build.js';

interface ParsedArgs {
  command: 'serve' | 'build' | 'inspect' | 'init' | 'help' | 'version';
  paths: string[];
  port: number;
  host: string;
  open: boolean;
  watch: boolean;
  configPath?: string;
  outDir: string;
  json: boolean;
  title?: string;
  noLocalIds: boolean;
}

const HELP_TEXT = `
refdoc — Cross-referenced markdown documentation indexer & web explorer

USAGE
  refdoc [paths...] [options]              Index docs and start web UI (alias for "serve")
  refdoc serve [paths...] [options]        Index docs, watch for changes, and serve web UI
  refdoc build [paths...] --out <dir>      Export standalone static web bundle
  refdoc inspect [paths...] [--json]       Print detected ID categories, counts & diagnostics
  refdoc init [paths...]                   Generate a starter refdoc.config.json

OPTIONS
  -p, --port <number>      Server port (default: 4173)
  -H, --host <addr>        Server bind address (default: 127.0.0.1)
  -c, --config <file>      Path to refdoc.config.json
  -o, --out <dir>          Output directory for "build" (default: ./refdoc-site)
  -t, --title <text>       Custom title shown in the UI header
      --no-open            Do not open the browser automatically
      --no-watch           Disable file watching / live reload
      --no-local-ids       Disable document-local ID autodetection
      --json               Output machine-readable JSON (for "inspect")
  -h, --help               Show this help message
  -v, --version            Show version

EXAMPLES
  npx podgorniy/refdoc ./docs ./backstage
  npx podgorniy/refdoc inspect ./docs ./backstage
  npx podgorniy/refdoc build ./docs --out ./site
`.trim();

function parseArgs(argv: string[]): ParsedArgs {
  const res: ParsedArgs = {
    command: 'serve',
    paths: [],
    port: 4173,
    host: '127.0.0.1',
    open: true,
    watch: true,
    outDir: './refdoc-site',
    json: false,
    noLocalIds: false,
  };

  let i = 0;
  if (argv[0] && ['serve', 'build', 'inspect', 'init'].includes(argv[0])) {
    res.command = argv[0] as ParsedArgs['command'];
    i = 1;
  }

  for (; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      res.command = 'help';
      return res;
    }
    if (arg === '-v' || arg === '--version') {
      res.command = 'version';
      return res;
    }
    if (arg === '-p' || arg === '--port') {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val) || val < 1 || val > 65535) {
        throw new Error(`Invalid --port value: ${argv[i]}`);
      }
      res.port = val;
    } else if (arg === '-H' || arg === '--host') {
      res.host = argv[++i] ?? '127.0.0.1';
    } else if (arg === '-c' || arg === '--config') {
      res.configPath = argv[++i];
    } else if (arg === '-o' || arg === '--out') {
      res.outDir = argv[++i] ?? './refdoc-site';
    } else if (arg === '-t' || arg === '--title') {
      res.title = argv[++i];
    } else if (arg === '--no-open') {
      res.open = false;
    } else if (arg === '--no-watch') {
      res.watch = false;
    } else if (arg === '--no-local-ids') {
      res.noLocalIds = true;
    } else if (arg === '--json') {
      res.json = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg} (run "refdoc --help" for usage)`);
    } else {
      res.paths.push(arg);
    }
  }

  return res;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.command === 'help') {
    console.log(HELP_TEXT);
    return;
  }
  if (args.command === 'version') {
    console.log('refdoc 0.1.0');
    return;
  }

  const config = resolveConfig(args.paths, {
    configPath: args.configPath,
    overrides: {
      ...(args.title ? { title: args.title } : {}),
      ...(args.noLocalIds ? { autodetect: { localIds: false } } : {}),
    },
  });

  if (args.command === 'inspect') {
    const { index } = buildIndex(config);
    if (args.json) {
      console.log(
        JSON.stringify(
          {
            title: index.title,
            roots: index.roots,
            stats: index.stats,
            categories: index.categories,
            diagnostics: {
              danglingCount: index.diagnostics.danglingKeys.length,
              orphanCount: index.diagnostics.orphanKeys.length,
              multiDefinedCount: index.diagnostics.multiDefinedKeys.length,
              danglingSample: index.diagnostics.danglingKeys.slice(0, 20),
              orphanSample: index.diagnostics.orphanKeys.slice(0, 20),
              multiDefinedSample: index.diagnostics.multiDefinedKeys.slice(0, 20),
            },
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log(`\nrefdoc inspect — ${index.title}`);
    console.log(
      `Indexed ${index.stats.docCount} docs, ${index.stats.entityCount} IDs (${index.stats.globalEntityCount} global, ${index.stats.localEntityCount} local), ${index.stats.definitionCount} definitions, ${index.stats.referenceCount} references in ${index.stats.indexTimeMs}ms.\n`,
    );
    console.log('Detected Categories:');
    for (const cat of index.categories) {
      const badge = cat.autodetected ? 'auto' : 'custom';
      console.log(
        `  - ${cat.label.padEnd(32)} [${cat.scope}/${badge}]  ${String(cat.entityCount).padStart(4)} IDs · ${String(cat.definitionCount).padStart(4)} defs · ${String(cat.referenceCount).padStart(5)} refs   (${cat.patternSource})`,
      );
    }
    console.log('\nDiagnostics:');
    console.log(
      `  - Undefined (dangling) IDs : ${index.diagnostics.danglingKeys.length}${index.diagnostics.danglingKeys.length ? '  e.g. ' + index.diagnostics.danglingKeys.slice(0, 8).join(', ') : ''}`,
    );
    console.log(
      `  - Orphan (unreferenced) IDs: ${index.diagnostics.orphanKeys.length}${index.diagnostics.orphanKeys.length ? '  e.g. ' + index.diagnostics.orphanKeys.slice(0, 8).join(', ') : ''}`,
    );
    console.log(
      `  - Multi-defined global IDs : ${index.diagnostics.multiDefinedKeys.length}${index.diagnostics.multiDefinedKeys.length ? '  e.g. ' + index.diagnostics.multiDefinedKeys.slice(0, 8).join(', ') : ''}`,
    );
    console.log('');
    return;
  }

  if (args.command === 'init') {
    const outPath = path.resolve(process.cwd(), 'refdoc.config.json');
    if (fs.existsSync(outPath)) {
      throw new Error(`refdoc.config.json already exists at ${outPath}`);
    }
    const { index } = buildIndex(config);
    const starter = {
      title: index.title,
      roots: args.paths.length > 0 ? args.paths : ['./docs'],
      autodetect: {
        dashed: true,
        compact: true,
        bracketed: true,
        wikilinks: true,
        docPaths: true,
        localIds: true,
      },
      excludeIds: ['SHA-256', 'UTF-8'],
      authorityPaths: [],
      categories: [
        {
          id: 'example-custom',
          label: 'Custom IDs (example)',
          pattern: '\\bCUSTOM-\\d+\\b',
          color: '#10b981',
          scope: 'global',
        },
      ],
    };
    fs.writeFileSync(outPath, JSON.stringify(starter, null, 2) + '\n', 'utf8');
    console.log(
      `Created ${outPath} (autodetected ${index.categories.length} categories across ${index.stats.docCount} docs).`,
    );
    return;
  }

  if (args.command === 'build') {
    const res = buildStaticSite(config, args.outDir);
    console.log(
      `Built static refdoc site at ${res.outDir} (${res.docCount} docs, ${res.entityCount} IDs, ${res.indexTimeMs}ms).`,
    );
    return;
  }

  // Default: serve
  const running = await startServer(config, {
    host: args.host,
    port: args.port,
    open: args.open,
    watch: args.watch,
  });

  const { index } = running.getBuildResult();
  console.log(`\n  refdoc ready at ${running.url}`);
  console.log(
    `  Indexed ${index.stats.docCount} docs · ${index.stats.globalEntityCount} global IDs · ${index.stats.referenceCount} cross-refs (${index.stats.indexTimeMs}ms)`,
  );
  console.log(`  Watching: ${args.watch ? 'enabled (live reload)' : 'disabled'}`);
  console.log('  Press Ctrl+C to stop.\n');

  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('refdoc error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
