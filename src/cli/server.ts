import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../core/indexer.js';
import {
  buildNavigationHash,
  NavigationRequest,
  NavigationTarget,
  resolveNavigationTarget,
} from '../core/navigate.js';
import {
  AnswerUpdateRequest,
  BuildIndexResult,
  ResolvedRefdocConfig,
} from '../core/types.js';
import {
  AnswerValidationError,
  applyAnswerUpdate,
  isPathWritable,
  loadAnswersSidecar,
  RevisionConflictError,
  sidecarPathForDoc,
  writeAnswersSidecarAtomic,
} from '../core/answers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INSTANCE_REGISTRY_PATH = path.join(os.tmpdir(), 'refdoc-instances.json');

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
  initialNav?: NavigationRequest;
  /** Disable registering in the shared temp instance registry (useful in isolated tests). */
  registerInstance?: boolean;
}

export interface RunningServer {
  url: string;
  openUrl: string;
  port: number;
  close(): Promise<void>;
  getBuildResult(): BuildIndexResult;
  navigate(req: NavigationRequest): { target: NavigationTarget; clientsNotified: number };
}

export interface RegisteredInstance {
  pid: number;
  url: string;
  host: string;
  port: number;
  roots: string[];
  startedAt: string;
}

export interface HealthPayload {
  ok: true;
  app: 'refdoc';
  pid: number;
  url: string;
  roots: string[];
  clients: number;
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

export function openBrowser(url: string): void {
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

function readRegistry(): RegisteredInstance[] {
  try {
    if (!fs.existsSync(INSTANCE_REGISTRY_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(INSTANCE_REGISTRY_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as RegisteredInstance[]) : [];
  } catch {
    return [];
  }
}

function writeRegistry(entries: RegisteredInstance[]): void {
  try {
    fs.writeFileSync(INSTANCE_REGISTRY_PATH, JSON.stringify(entries, null, 2), 'utf8');
  } catch {
    // Best-effort registry persistence
  }
}

function registerInstanceEntry(entry: RegisteredInstance): void {
  const existing = readRegistry().filter((e) => e.url !== entry.url && e.pid !== entry.pid);
  existing.push(entry);
  writeRegistry(existing);
}

function unregisterInstanceEntry(url: string): void {
  const existing = readRegistry();
  const next = existing.filter((e) => e.url !== url);
  if (next.length !== existing.length) {
    writeRegistry(next);
  }
}

function rootsCoveredBy(requestedRoots: string[], serverRoots: string[]): boolean {
  if (requestedRoots.length === 0) return true;
  const normServer = serverRoots.map((r) => path.resolve(r));
  return requestedRoots.every((req) => {
    const normReq = path.resolve(req);
    return normServer.some(
      (srv) => normReq === srv || normReq.startsWith(srv + path.sep),
    );
  });
}

async function probeHealth(url: string): Promise<HealthPayload | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 450);
  try {
    const res = await fetch(`${url}/api/health`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<HealthPayload>;
    if (data && data.ok === true && data.app === 'refdoc') {
      return data as HealthPayload;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Find an already-running refdoc instance matching the requested roots (or any live
 * instance if no explicit roots were specified).
 */
export async function findRunningInstance(opts: {
  host: string;
  port: number;
  explicitPaths: string[];
  cwd?: string;
}): Promise<HealthPayload | null> {
  const cwd = opts.cwd ?? process.cwd();
  const resolvedReqRoots = opts.explicitPaths.map((p) => path.resolve(cwd, p));

  // 1. Check the requested/default port directly first
  const directUrl = `http://${opts.host}:${opts.port}`;
  const directHealth = await probeHealth(directUrl);
  if (directHealth && rootsCoveredBy(resolvedReqRoots, directHealth.roots)) {
    return directHealth;
  }

  // 2. Check registered live instances (most recent first) and prune stale ones
  const entries = readRegistry();
  if (entries.length === 0) return null;

  const liveEntries: RegisteredInstance[] = [];
  let matched: HealthPayload | null = null;

  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    const health = await probeHealth(entry.url);
    if (!health) continue;
    liveEntries.unshift(entry);
    if (!matched && rootsCoveredBy(resolvedReqRoots, health.roots)) {
      matched = health;
    }
  }

  if (liveEntries.length !== entries.length) {
    writeRegistry(liveEntries);
  }

  return matched;
}

export async function sendRemoteNavigate(
  baseUrl: string,
  req: NavigationRequest,
): Promise<{
  ok: boolean;
  clientsNotified: number;
  target: NavigationTarget;
  openUrl: string;
  error?: string;
}> {
  const res = await fetch(`${baseUrl}/api/navigate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = (await res.json()) as {
    ok: boolean;
    clientsNotified: number;
    target: NavigationTarget;
    openUrl: string;
    error?: string;
  };
  return data;
}

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        aborted = true;
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export async function startServer(
  config: ResolvedRefdocConfig,
  opts: ServeOptions,
): Promise<RunningServer> {
  const webDir = opts.webDir ?? resolveWebDir();
  let current = buildIndex(config);
  const sseClients = new Set<http.ServerResponse>();
  const answerWriteLocks = new Map<string, Promise<void>>();
  const recentSelfWrites = new Map<string, number>();
  let boundUrl = '';

  const markSelfWrite = (absPath: string) => {
    const now = Date.now();
    recentSelfWrites.set(path.resolve(absPath), now + 600);
    for (const [k, exp] of recentSelfWrites) {
      if (exp <= now) recentSelfWrites.delete(k);
    }
  };

  const isRecentSelfWrite = (root: string, filename: string | Buffer | null): boolean => {
    if (!filename) return false;
    const abs = path.resolve(root, String(filename));
    const exp = recentSelfWrites.get(abs);
    if (!exp) return false;
    if (exp <= Date.now()) {
      recentSelfWrites.delete(abs);
      return false;
    }
    return true;
  };

  const withAnswerLock = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = answerWriteLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(
      () => {
        if (answerWriteLocks.get(key) === cleanup) answerWriteLocks.delete(key);
      },
      () => {
        if (answerWriteLocks.get(key) === cleanup) answerWriteLocks.delete(key);
      },
    );
    answerWriteLocks.set(key, cleanup);
    return next;
  };

  const isAllowedOrigin = (originHeader: string | undefined): boolean => {
    if (!originHeader) return true;
    try {
      const origin = new URL(originHeader);
      const bound = new URL(boundUrl);
      const samePort = origin.port === bound.port;
      const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]', bound.hostname]);
      return origin.protocol === bound.protocol && samePort && localHosts.has(origin.hostname);
    } catch {
      return false;
    }
  };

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

  const triggerNavigate = (
    navReq: NavigationRequest,
  ): { target: NavigationTarget; clientsNotified: number } => {
    let target = resolveNavigationTarget(current.index, navReq);
    // If a newly written doc was requested before the fs.watch debounce fired (or with watch disabled),
    // re-index immediately so `make show DOC=backstage/open/<new>.md` never races.
    if (navReq.doc && !target.docPath) {
      try {
        current = buildIndex(config);
        broadcast({
          type: 'reindexed',
          generatedAt: current.index.generatedAt,
          stats: current.index.stats,
        });
        target = resolveNavigationTarget(current.index, navReq);
      } catch (err) {
        console.error(
          '[refdoc] Navigate re-index error:',
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    broadcast({
      type: 'navigate',
      mode: target.mode,
      docPath: target.docPath,
      anchorId: target.anchorId,
      pinKeys: target.pinKeys,
      focusKey: target.focusKey,
    });
    return { target, clientsNotified: sseClients.size };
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
          if (isRecentSelfWrite(root, filename)) return;
          scheduleRebuild();
        });
        watchers.push(w);
      } catch {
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

    if (pathname === '/api/health') {
      const payload: HealthPayload = {
        ok: true,
        app: 'refdoc',
        pid: process.pid,
        url: boundUrl,
        roots: config.roots,
        clients: sseClients.size,
      };
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(JSON.stringify(payload));
      return;
    }

    if (pathname === '/api/navigate' && req.method === 'POST') {
      readJsonBody(req)
        .then((body) => {
          const navReq = (body ?? {}) as NavigationRequest;
          const { target, clientsNotified } = triggerNavigate(navReq);
          const hash = buildNavigationHash(target);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-cache',
          });
          res.end(
            JSON.stringify({
              ok: true,
              clientsNotified,
              target,
              openUrl: `${boundUrl}/${hash}`,
            }),
          );
        })
        .catch((err) => {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        });
      return;
    }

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

    if (pathname === '/api/answers' && req.method === 'GET') {
      const docPath = reqUrl.searchParams.get('path') ?? '';
      const payload = current.renderedDocs[docPath];
      if (!payload || !payload.answers) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: `No answers sidecar for document: ${docPath}` }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(JSON.stringify({ ok: true, ...payload.answers }));
      return;
    }

    if (pathname === '/api/answers' && req.method === 'POST') {
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
      if (!contentType.includes('application/json')) {
        res.writeHead(415, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Expected Content-Type: application/json' }));
        return;
      }
      if (!isAllowedOrigin(req.headers.origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Cross-origin answer writes are forbidden' }));
        return;
      }
      readJsonBody(req)
        .then(async (body) => {
          const updateReq = (body ?? {}) as AnswerUpdateRequest;
          const docPath = typeof updateReq.path === 'string' ? updateReq.path : '';
          const absDocPath = current.absPathByRelPath[docPath];
          if (!docPath || !absDocPath) {
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: `Document not found: ${docPath}` }));
            return;
          }
          if (
            !config.answers.enabled ||
            !isPathWritable(docPath, config.answers.writablePaths, absDocPath, config.configDir)
          ) {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                ok: false,
                code: 'READ_ONLY',
                error: `Answers for "${docPath}" are read-only (configure answers.writablePaths or --writable).`,
              }),
            );
            return;
          }

          await withAnswerLock(docPath, async () => {
            const latest = loadAnswersSidecar(absDocPath);
            if (!latest) {
              res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: `No answers sidecar found for ${docPath}` }));
              return;
            }
            try {
              const updated = applyAnswerUpdate(latest, updateReq);
              const absSidecarPath = sidecarPathForDoc(absDocPath);
              markSelfWrite(absSidecarPath);
              writeAnswersSidecarAtomic(absSidecarPath, updated);
              current = buildIndex(config);
              const refreshed = current.renderedDocs[docPath]?.answers;
              broadcast({
                type: 'answers-updated',
                docPath,
                revision: updated.revision,
                summary: refreshed?.summary,
              });
              res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-cache',
              });
              res.end(
                JSON.stringify({
                  ok: true,
                  sidecar: updated,
                  summary: refreshed?.summary,
                  answers: refreshed,
                }),
              );
            } catch (err) {
              if (err instanceof RevisionConflictError) {
                res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(
                  JSON.stringify({
                    ok: false,
                    code: err.code,
                    error: err.message,
                    latest: err.latest,
                  }),
                );
                return;
              }
              if (err instanceof AnswerValidationError) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(
                  JSON.stringify({
                    ok: false,
                    code: err.code,
                    error: err.message,
                    details: err.details,
                  }),
                );
                return;
              }
              throw err;
            }
          });
        })
        .catch((err) => {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        });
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

  boundUrl = `http://${opts.host}:${boundPort}`;

  let initialHash = '';
  if (opts.initialNav && (opts.initialNav.doc || opts.initialNav.ids?.length || opts.initialNav.view)) {
    const initialTarget = resolveNavigationTarget(current.index, opts.initialNav);
    for (const w of initialTarget.warnings) {
      console.warn(`  [refdoc] Warning: ${w}`);
    }
    initialHash = buildNavigationHash(initialTarget);
  }

  const openUrl = initialHash ? `${boundUrl}/${initialHash}` : boundUrl;

  if (opts.registerInstance !== false) {
    registerInstanceEntry({
      pid: process.pid,
      url: boundUrl,
      host: opts.host,
      port: boundPort,
      roots: config.roots,
      startedAt: new Date().toISOString(),
    });
  }

  if (opts.open) {
    openBrowser(openUrl);
  }

  return {
    url: boundUrl,
    openUrl,
    port: boundPort,
    getBuildResult: () => current,
    navigate: triggerNavigate,
    close: async () => {
      if (opts.registerInstance !== false) {
        unregisterInstanceEntry(boundUrl);
      }
      if (rebuildTimer) clearTimeout(rebuildTimer);
      for (const w of watchers) w.close();
      for (const res of sseClients) res.end();
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
