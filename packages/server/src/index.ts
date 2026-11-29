import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  GuideSettings,
  Engine,
  GraphStore,
  initProject,
  paths,
  SchemaError,
  InvalidRefError,
  RevertConflictError,
} from '@quillgon/core';
import { createSuite } from '@quillgon/agents';
import { projectSnapshot, sceneDetail } from './snapshot.js';
import { registerEncounterRoutes } from './encounters.js';
import { registerEditionRoutes } from './edition.js';
import { registerChronologyRoutes } from './chronology.js';
import { registerVersionRoutes } from './versions.js';
import { registerArchiveRoutes, automaticPoint } from './archives.js';
import { registerLibraryRoutes, withLibrary } from './library.js';
import { registerCharacterProfileRoutes } from './character-profiles.js';
import { coverAvailability, coverImage, CoverOptions, generateCover, listCovers } from './covers.js';
import { Binary, HttpError, pick, type Handler } from './routes.js';
import { registerDictationRoutes } from './dictation-routes.js';
import { registerInterviewsRoutes } from './interviews-routes.js';
import { registerResearchRoutes } from './research-routes.js';
import { registerManuscriptRoutes } from './manuscript-routes.js';
import { registerRippleRoutes } from './ripple-routes.js';
import { registerPlanningRoutes } from './planning-routes.js';
import { registerStyleRoutes } from './style-routes.js';
import { registerEditorialRoutes } from './editorial-routes.js';
import { registerHistoryRoutes } from './history-routes.js';

interface Job {
  id: string;
  name: string;
  state: 'running' | 'done' | 'error';
  stage: string;
  detail: string;
  result?: unknown;
  error?: string;
  started: number;
}

const bookHome = () => process.env.QUILLGON_BOOK_HOME || os.homedir();
const recentFile = () => path.join(bookHome(), '.quillgon', 'recent.json');
const MAX_BODY = 20 * 1024 * 1024;

const TOKEN_HEADER = 'x-quillgon-token';
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export interface ServerOptions {
  staticDir?: string;
  /** Required on every API request. Defaults to QUILLGON_TOKEN, else a random per-launch value. */
  token?: string;
  /** Extra browser origins allowed to call the API (same-origin requests are always allowed). */
  allowedOrigins?: string[];
}

/**
 * The local boundary between the UI and the core. JSON over HTTP, server-sent events for
 * job progress and file changes. Single user, binds to localhost only.
 *
 * Binding to localhost is not enough on its own: any web page the author visits can send
 * requests to 127.0.0.1, and DNS rebinding can make those requests same-origin. So every
 * API request must carry the per-launch token (injected into the UI's index.html), the
 * Host header must be a loopback name, browser requests must come from an allowed origin,
 * and request bodies must be JSON.
 */
export class NovelServer {
  engine: Engine | null = null;
  private routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler; open: boolean }[] = [];
  private clients = new Set<http.ServerResponse>();
  private jobs = new Map<string, Job>();
  private watcher: fs.FSWatcher | null = null;
  private quietUntil = 0;
  private reloadTimer: NodeJS.Timeout | null = null;
  /** Jobs run one at a time: they share one store, one index and one git repo. */
  private queue: Promise<unknown> = Promise.resolve();
  private active = 0;
  /** Stops the research run in progress (one at a time; runs queue like every store job). */
  researchStop: AbortController | null = null;
  /** An external edit that arrived while a job was running; reloaded when the queue drains. */
  private pendingReload: string | null = null;
  readonly http: http.Server;
  readonly token: string;
  private allowedOrigins: Set<string>;

  constructor(private opts: ServerOptions = {}) {
    this.token = opts.token || process.env.QUILLGON_TOKEN || randomBytes(24).toString('base64url');
    this.allowedOrigins = new Set(opts.allowedOrigins ?? []);
    this.http = http.createServer((req, res) => this.handle(req, res));
    this.register();
  }

  listen(port = 4317, host = '127.0.0.1'): Promise<number> {
    return new Promise((resolve) => {
      this.http.listen(port, host, () => resolve((this.http.address() as { port: number }).port));
    });
  }

  close() {
    this.watcher?.close();
    for (const c of this.clients) c.end();
    this.engine?.store.close();
    this.http.close();
  }

  // ------------------------------------------------------------------ project lifecycle

  open(dir: string) {
    if (typeof dir !== 'string' || !dir.trim()) throw new HttpError(400, 'dir is required');
    const abs = path.resolve(expandHome(dir));
    if (!fs.existsSync(path.join(abs, paths.book))) throw new HttpError(404, `no book.yaml in ${abs}`);
    // Open the new book before closing the current one, so a book that fails to load
    // leaves the current one usable.
    const store = GraphStore.open(abs);
    try {
      if (!store.issues.some(issue => issue.file === paths.book && issue.severity === 'error')) {
        withLibrary(bookHome(), library => library.register(store));
      }
    } catch (error) {
      store.close();
      throw error;
    }
    const engine = new Engine(store, createSuite(store));
    this.watcher?.close();
    this.watcher = null;
    this.engine?.store.close();
    this.engine = engine;
    store.on((e) => {
      this.quietUntil = Date.now() + 800;
      this.broadcast('store', e);
      if (e.type === 'committed' && store.book.book_id) {
        try { automaticPoint(bookHome(), store.book.book_id); }
        catch (error) { this.broadcast('backup-error', { message: (error as Error).message }); }
      }
    });
    this.watch(abs);
    rememberRecent(abs, store.book.title, store.book.kind);
    this.broadcast('reloaded', { opened: abs });
    return engine;
  }

  unloadBook() {
    this.assertIdle('close the book');
    this.watcher?.close();
    this.watcher = null;
    this.engine?.store.close();
    this.engine = null;
    this.broadcast('reloaded', { opened: null });
  }

  private watch(dir: string) {
    try {
      this.watcher = fs.watch(dir, { recursive: true }, (_ev, file) => {
        if (!file || /^(\.engine|\.git|reports|audio)[\\/]?/.test(String(file))) return;
        if (Date.now() < this.quietUntil) return;
        if (this.reloadTimer) clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => this.externalReload(String(file)), 300);
      });
    } catch {
      // Recursive watch unsupported: external edits show up on next reload.
    }
  }

  /** Never swap the project out from under a running job: wait for the queue to drain. */
  private externalReload(file: string) {
    if (this.active) {
      this.pendingReload = file;
      return;
    }
    this.engine?.store.reload();
    this.broadcast('reloaded', { file });
  }

  /** Refuse operations that replace the whole project (branch switch, revert) while a job runs. */
  assertIdle(what: string) {
    if (this.active) throw new HttpError(409, `wait for the running job to finish before you ${what}`);
  }

  // ------------------------------------------------------------------ events and jobs

  broadcast(type: string, data: unknown) {
    const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) c.write(msg);
  }

  /** Run a long operation in the background; progress and completion go out over SSE. */
  job(name: string, fn: (progress: (stage: string, detail?: string) => void) => Promise<unknown>, opts: { queue?: boolean } = {}): { job: string } {
    const id = `${name}-${randomUUID().slice(0, 8)}`;
    // Store jobs share one store, index and repo, so they queue; independent ones (queue: false) don't.
    const inQueue = opts.queue !== false;
    const queued = inQueue && this.active > 0;
    const job: Job = { id, name, state: 'running', stage: queued ? 'queued' : 'starting', detail: queued ? 'Waiting for the current job to finish' : '', started: Date.now() };
    this.jobs.set(id, job);
    if (inQueue) this.active++;
    this.broadcast('job', job);
    const progress = (stage: string, detail = '') => {
      job.stage = stage;
      job.detail = detail;
      this.broadcast('job', job);
    };
    const run = inQueue
      ? this.queue.then(() => {
          if (queued) progress('starting');
          return fn(progress);
        })
      : Promise.resolve().then(() => fn(progress));
    if (inQueue) this.queue = run.catch(() => undefined);
    run
      .then((result) => {
        job.state = 'done';
        job.result = result;
      })
      .catch((e: Error) => {
        job.state = 'error';
        job.error = e.message;
      })
      .finally(() => {
        if (inQueue) this.active--;
        this.broadcast('job', job);
        if (!this.active && this.pendingReload) {
          const file = this.pendingReload;
          this.pendingReload = null;
          this.externalReload(file);
        }
        // Keep finished jobs a while for late pollers.
        setTimeout(() => this.jobs.delete(id), 10 * 60_000).unref();
      });
    return { job: id };
  }

  // ------------------------------------------------------------------ routing

  private route(method: string, p: string, handler: Handler, open = false) {
    const keys: string[] = [];
    const pattern = new RegExp('^' + p.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
    this.routes.push({ method, pattern, keys, handler, open });
  }

  /** A browser origin is allowed if it is this server itself or explicitly configured. */
  private originAllowed(origin: string | undefined, host: string): boolean {
    if (!origin) return true; // not a browser, or a same-origin GET
    return origin === `http://${host}` || this.allowedOrigins.has(origin);
  }

  private tokenMatches(given: string | null | undefined): boolean {
    if (!given) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const host = req.headers.host ?? '';
    // DNS rebinding: a page on attacker.example resolved to 127.0.0.1 still sends its own Host.
    if (!LOOPBACK_HOST.test(host)) return send(res, 421, { error: 'unexpected Host header' });
    const origin = req.headers.origin;
    const allowed = this.originAllowed(origin, host);
    if (origin && allowed && origin !== `http://${host}`) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'origin');
      res.setHeader('access-control-allow-headers', `content-type, ${TOKEN_HEADER}`);
      res.setHeader('access-control-allow-methods', 'GET,POST,PUT,DELETE,OPTIONS');
    }
    if (req.method === 'OPTIONS') return void res.writeHead(allowed ? 204 : 403).end();

    if (!url.pathname.startsWith('/api/')) return this.serveStatic(url.pathname, res);

    if (!allowed) return send(res, 403, { error: 'origin not allowed' });
    const given = req.headers[TOKEN_HEADER];
    // EventSource, <img> and download links cannot set headers, so the event stream and
    // cover images (read-only GETs) also accept ?token=.
    const queryToken = req.method === 'GET' && (url.pathname === '/api/events' || /^\/api\/covers\/[^/]+\/image$/.test(url.pathname) || /^\/api\/sessions\/[^/]+\/audio\/[^/]+$/.test(url.pathname));
    const token = typeof given === 'string' ? given : queryToken ? url.searchParams.get('token') : null;
    if (!this.tokenMatches(token)) return send(res, 401, { error: 'missing or invalid API token' });

    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`event: hello\ndata: {}\n\n`);
      this.clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(ping);
        this.clients.delete(res);
      });
      return;
    }

    if (!url.pathname.startsWith('/api/')) return this.serveStatic(url.pathname, res);

    for (const r of this.routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.pattern);
      if (!m) continue;
      try {
        const body = req.method === 'GET' ? {} : await readBody(req, url.pathname === '/api/library/archives/restore');
        if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'request body must be a JSON object');
        if (!r.open && !this.engine) throw new HttpError(409, 'no project is open');
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        const out = await r.handler({ params, query: url.searchParams, body, engine: this.engine!, server: this });
        if (Buffer.isBuffer(out)) {
          res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', ...(url.searchParams.has('download') ? { 'content-disposition': 'attachment; filename="book-cover.png"' } : {}) });
          return void res.end(out);
        }
        if (out instanceof Binary) {
          res.writeHead(200, { 'content-type': out.type, 'cache-control': 'no-store' });
          return void res.end(out.data);
        }
        return send(res, 200, out === undefined ? { ok: true } : out);
      } catch (e) {
        if (e instanceof SchemaError) return send(res, 422, { error: e.message, issues: e.issues });
        if (e instanceof HttpError) return send(res, e.status, { error: e.message, data: e.data });
        if (e instanceof InvalidRefError) return send(res, 400, { error: e.message });
        if (e instanceof RevertConflictError) return send(res, 409, { error: e.message, data: { files: e.files } });
        // Programming errors are the server's fault; everything else is a refused request.
        if (e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError) {
          console.error(e);
          return send(res, 500, { error: (e as Error).message });
        }
        return send(res, 400, { error: (e as Error).message });
      }
    }
    send(res, 404, { error: `no route for ${req.method} ${url.pathname}` });
  }

  private serveStatic(p: string, res: http.ServerResponse) {
    const dir = this.opts.staticDir;
    if (!dir || !fs.existsSync(dir)) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('Quillgon API. Build the UI with `pnpm build` or run `pnpm dev`.');
    }
    const root = path.resolve(dir);
    let file = path.join(root, path.normalize(decodeURIComponentSafe(p)).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.json': 'application/json' };
    if (path.extname(file) === '.html') {
      // The UI reads its API token from here. Only same-machine pages can read it: the Host
      // check refuses rebound DNS names, and there are no CORS headers for other origins.
      const html = fs.readFileSync(file, 'utf8').replace('</head>', `  <meta name="quillgon-token" content="${this.token}" />\n  </head>`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return void res.end(html);
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }

  // ------------------------------------------------------------------ API

  private register() {
    const r = this.route.bind(this);
    registerEncounterRoutes(r);
    registerEditionRoutes(r);
    registerChronologyRoutes(r);
    registerVersionRoutes(r);
    registerArchiveRoutes(r, bookHome);
    registerLibraryRoutes(r, bookHome, expandHome);
    registerCharacterProfileRoutes(r);

    // --- app & projects
    r('GET', '/api/health', ({ server }) => ({ ok: true, open: server.engine?.store.dir ?? null, recent: recent() }), true);
    r('POST', '/api/open', ({ body, server }) => (server.assertIdle('open another book'), server.open(body.dir), { ok: true }), true);
    r(
      'POST',
      '/api/init',
      async ({ body, server }) => {
        const dir = path.resolve(expandHome(body.dir));
        const kind = ['novel', 'life-story', 'memoir', 'guide'].includes(body.kind) ? body.kind : 'novel';
        const g = body.guide && typeof body.guide === 'object' ? body.guide : {};
        const store = await initProject(dir, {
          title: body.title,
          genre: body.genre,
          target_words: Number(body.target_words) || undefined,
          offline: !!body.offline,
          codex: !!body.codex,
          kind,
          subject_name: typeof body.subject_name === 'string' ? body.subject_name : undefined,
          life: {
            ...(body.subject === 'self' || body.subject === 'other' ? { subject: body.subject } : {}),
            ...(body.audience === 'family' || body.audience === 'public' ? { audience: body.audience } : {}),
            ...(typeof body.born === 'string' ? { born: body.born } : {}),
          },
          ...(kind === 'guide' ? { guide: GuideSettings.partial().parse(pick(g, ['preset', 'reader', 'promise', 'method', 'jurisdiction', 'as_of'])) } : {}),
        });
        store.close();
        server.open(dir);
        return { ok: true, dir };
      },
      true,
    );
    r(
      'POST',
      '/api/open-sample',
      async ({ server }) => {
        const dir = path.join(bookHome(), 'Novels', 'The-Tidekeepers-Ledger');
        if (!fs.existsSync(path.join(dir, paths.book))) {
          const here = path.dirname(fileURLToPath(import.meta.url));
          const fixture = process.env.QUILLGON_FIXTURE_DIR || path.resolve(here, '../../../fixtures/novella');
          fs.mkdirSync(path.dirname(dir), { recursive: true });
          fs.cpSync(fixture, dir, { recursive: true, filter: (src) => !src.includes(`${path.sep}.engine`) });
          const store = GraphStore.open(dir, { noIndex: true });
          await store.repo.init();
          await store.checkpoint('The Tidekeeper’s Ledger (sample)');
          store.close();
        }
        server.open(dir);
        return { ok: true, dir };
      },
      true,
    );
    r('GET', '/api/jobs/:id', ({ params, server }) => server.jobs.get(params.id) ?? { id: params.id, state: 'gone' }, true);

    r('GET', '/api/project', ({ engine }) => projectSnapshot(engine));
    r('POST', '/api/reload', ({ engine, server }) => (server.assertIdle('reload'), engine.store.reload(), { ok: true }));
    r('GET', '/api/covers', ({ engine }) => ({ ...coverAvailability(engine.store.project), covers: listCovers(engine.store.dir) }));
    r('GET', '/api/covers/:id/image', ({ engine, params }) => {
      try { return coverImage(engine.store.dir, params.id); }
      catch { throw new HttpError(404, 'Cover not found'); }
    });
    r('POST', '/api/covers/generate', ({ engine, body, server }) => {
      const parsed = CoverOptions.safeParse(body);
      if (!parsed.success) throw new HttpError(422, 'Invalid cover options', parsed.error.issues);
      const available = coverAvailability(engine.store.project);
      if (!available.ready) throw new HttpError(409, available.reason!);
      if ([...server.jobs.values()].some(j => j.name === 'cover' && j.state === 'running')) throw new HttpError(409, 'A cover is already being generated.');
      // Capture this project's data before starting: opening another book cannot redirect the result.
      const project = structuredClone(engine.store.project);
      // Reads a snapshot and writes only covers/: it need not wait for (or hold up) store jobs.
      return server.job('cover', progress => generateCover(project, parsed.data, progress), { queue: false });
    });

    registerDictationRoutes(r);
    registerInterviewsRoutes(r);
    registerResearchRoutes(r);
    registerManuscriptRoutes(r);
    registerRippleRoutes(r);
    registerPlanningRoutes(r);
    registerStyleRoutes(r);
    registerEditorialRoutes(r);
    registerHistoryRoutes(r);
  }
}

// ------------------------------------------------------------------ helpers

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage, archive = false): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    const fail = (e: HttpError) => {
      if (failed) return;
      failed = true;
      req.resume(); // drain, so the error response can be sent
      reject(e);
    };
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > (archive ? 256 * 1024 * 1024 : MAX_BODY)) fail(new HttpError(413, 'request body too large'));
      else if (!failed) chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (archive && type === 'application/gzip') return resolve(Buffer.concat(chunks));
      const data = Buffer.concat(chunks).toString('utf8');
      if (!data) return resolve({});
      // JSON only: a cross-site form or text/plain "simple request" never reaches a handler.
      if (type !== 'application/json') return fail(new HttpError(415, 'request body must be application/json'));
      try {
        resolve(JSON.parse(data));
      } catch {
        fail(new HttpError(400, 'invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function decodeURIComponentSafe(p: string) {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

function expandHome(p: string) {
  return p.startsWith('~') ? path.join(bookHome(), p.slice(1)) : p;
}

function recent(): { dir: string; title: string; opened: string; kind?: string }[] {
  try {
    const entries = JSON.parse(fs.readFileSync(recentFile(), 'utf8')) as { dir: string; title: string; opened: string; kind?: string }[];
    return withLibrary(bookHome(), library => library.visibleRecents(entries));
  } catch {
    return [];
  }
}

function rememberRecent(dir: string, title: string, kind: string) {
  const RECENT = recentFile();
  const list = [{ dir, title, kind, opened: new Date().toISOString() }, ...recent().filter((r) => r.dir !== dir)].slice(0, 12);
  try {
    fs.mkdirSync(path.dirname(RECENT), { recursive: true });
    fs.writeFileSync(RECENT, JSON.stringify(list, null, 2));
  } catch {
    // not fatal
  }
}

export function hasPandoc(): boolean {
  try {
    execFileSync('pandoc', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export { projectSnapshot, sceneDetail };
export { exportManuscript, manuscriptMarkdown } from './export.js';
export { exportApproved, writeApprovedExport, PublicationFormat } from './publication.js';

export { HttpError } from './routes.js';

export type { Handler } from './routes.js';
