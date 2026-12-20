import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../core/indexer.js';
import { BuildIndexResult, ResolvedRefdocConfig } from '../core/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export interface ServeOptions {
  host: string;
  port: number;
  open: boolean;
  watch: boolean;
  webDir?: string;
}

export interface RunningServer {
  url: string;
  port: number;
  close(): Promise<void>;
  getBuildResult(): BuildIndexResult;
}

export function resolveWebDir(): string {
  const candidates = [
    path.join(__dirname, 'web'),
    path.resolve(__dirname, '..', 'dist', 'web'),
    path.resolve(__dirname, '..', '..', 'dist', 'web'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  throw new Error(
    `Could not locate built web assets (tried ${candidates.join(', ')}). Run "npm run build" first.`,
  );
}

function openBrowser(url: string): void {
  const platform = process.platform;
  try {
    if (platform === 'darwin') {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    } else if (platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    } else {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
    }
  } catch {
    // Non-fatal if browser open fails in headless environment
  }
}

export async function startServer(
  config: ResolvedRefdocConfig,
  opts: ServeOptions,
): Promise<RunningServer> {
  const webDir = opts.webDir ?? resolveWebDir();
  let current = buildIndex(config);
  const sseClients = new Set<http.ServerResponse>();

  const broadcast = (payload: Record<string, unknown>) => {
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  // Watch roots for changes if enabled
  const watchers: fs.FSWatcher[] = [];
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleRebuild = () => {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      try {
        current = buildIndex(config);
        broadcast({
          type: 'reindexed',
          generatedAt: current.index.generatedAt,
          stats: current.index.stats,
        });
      } catch (err) {
        console.error(
          '[refdoc] Re-index error:',
          err instanceof Error ? err.message : String(err),
        );
      }
    }, 220);
  };

  if (opts.watch) {
    for (const root of config.roots) {
      try {
        const w = fs.watch(root, { recursive: true }, (_event, filename) => {
          if (filename && !/\.(md|mdx|markdown|json)$/i.test(String(filename))) return;
          scheduleRebuild();
        });
        watchers.push(w);
      } catch {
        // Fallback: some Linux filesystems don't support recursive fs.watch
        try {
          const w = fs.watch(root, () => scheduleRebuild());
          watchers.push(w);
        } catch {
          // Ignore watch errors
        }
      }
    }
  }

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = reqUrl.pathname;

    if (pathname === '/api/index') {
      const body = JSON.stringify(current.index);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(body);
      return;
    }

    if (pathname === '/api/doc') {
      const docPath = reqUrl.searchParams.get('path') ?? '';
      const payload = current.renderedDocs[docPath];
      if (!payload) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: `Document not found: ${docPath}` }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(JSON.stringify(payload));
      return;
    }

    if (pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({ type: 'connected', watch: opts.watch })}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    // Serve static web assets
    const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const assetPath = path.resolve(webDir, cleanRel);
    if (!assetPath.startsWith(path.resolve(webDir))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
      const ext = path.extname(assetPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(assetPath).pipe(res);
      return;
    }

    // SPA fallback to index.html
    const indexHtml = path.join(webDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(indexHtml).pipe(res);
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  // Bind to requested port, or increment until a free port is found
  const boundPort = await new Promise<number>((resolve, reject) => {
    let attemptPort = opts.port;
    const maxAttempts = 20;
    let attempts = 0;

    const tryListen = () => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && attempts < maxAttempts) {
          attempts++;
          attemptPort++;
          tryListen();
        } else {
          reject(err);
        }
      });
      server.listen(attemptPort, opts.host, () => {
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : attemptPort);
      });
    };
    tryListen();
  });

  const url = `http://${opts.host}:${boundPort}`;
  if (opts.open) {
    openBrowser(url);
  }

  return {
    url,
    port: boundPort,
    getBuildResult: () => current,
    close: async () => {
      if (rebuildTimer) clearTimeout(rebuildTimer);
      for (const w of watchers) w.close();
      for (const res of sseClients) res.end();
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
