import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { BookLibrary, createArchive, estimate, GraphStore, ProviderProfiles, ReaderInput, restoreArchive, verifyArchive, withRunTrace } from '@quillgon/core';
import { createSuite, OfflineSuite } from '@quillgon/agents';
import { copyFixture } from '../../core/test/helpers.js';
import { probeProfile } from '../src/providers.js';

it('binds credentials to device connections, discovers models and follows one allowed fallback without changing manuscript content', async () => {
  const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-provider-')), home = temp();
  const beforeHome = process.env.QUILLGON_BOOK_HOME, beforeOffline = process.env.QUILLGON_OFFLINE;
  process.env.QUILLGON_BOOK_HOME = home; delete process.env.QUILLGON_OFFLINE;
  // Exercise HTTP routing with an isolated credential store. Installed Studio tests cover Windows DPAPI.
  const device = new ProviderProfiles(home, 'local'), store = GraphStore.open(copyFixture(), { noIndex: true }), library = new BookLibrary(home);
  const keyA = 'sample-primary-credential', keyB = 'sample-fallback-credential';
  const received: { url: string; auth?: string; model?: string }[] = [];
  const input = ReaderInput.parse({ scene: 's01', scene_number: 1, prose: 'A light came on.', log: [], mode: 'prose', fairness_question: null });
  const answer = await new OfflineSuite().read(input);
  let primaryStatus = 503;
  const mock = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const model = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()).model : undefined;
    received.push({ url: req.url!, auth: req.headers.authorization, ...(model ? { model } : {}) });
    res.setHeader('content-type','application/json');
    if (req.method === 'GET' && req.url?.endsWith('/models')) res.end(JSON.stringify({ data: [{ id: 'local-test' }] }));
    else if (req.url?.startsWith('/primary')) { res.statusCode = primaryStatus; res.end('Provider unavailable'); }
    else res.end(JSON.stringify({ model: 'local-test', choices: [{ message: {content: JSON.stringify(answer)} }], usage: { prompt_tokens: 18, completion_tokens: 7 } }));
  });
  mock.listen(0, '127.0.0.1'); await once(mock,'listening');
  const url = 'http://127.0.0.1:' + (mock.address() as { port: number }).port;
  try {
    const make = (name: string, key: string) => device.save({ name, provider: 'openai-compatible', endpoint: url + '/' + name, model: 'local-test', key });
    const primary = make('primary', keyA), fallback = make('fallback', keyB);
    expect(device.list().every(p => p.hasKey)).toBe(true);
    expect(() => device.save({ ...primary, endpoint: url + '/other' })).toThrow('new endpoint');
    expect((await probeProfile(primary.id))[0]).toMatchObject({ outcome: 'Connected', models: ['local-test'] });
    expect(received.pop()).toEqual({ url: '/primary/models', auth: 'Bearer ' + keyA });
    const book = library.register(store);
    store.updateBook({ provider_routes: { read: { primary: primary.id, model: 'primary-reader', fallback: fallback.id, fallback_model: 'backup-reader' } } });
    expect(estimate(store.project).lines.find(l => l.agent === 'reader')).toMatchObject({ model: 'primary-reader', unpriced: true });
    const before = fs.readFileSync(path.join(store.dir, 'scenes/s01/prose.md'));
    const trace: unknown[] = [], suite = createSuite(store);
    const run = () => withRunTrace({ check() {}, start(ctx) { trace.push(ctx); return result => { trace.push(result); }; } }, () => suite.read(input));
    expect(await run()).toEqual(answer);
    expect(received).toEqual([{ url: '/primary/chat/completions', auth: 'Bearer ' + keyA, model: 'primary-reader' }, { url: '/fallback/chat/completions', auth: 'Bearer ' + keyB, model: 'backup-reader' }]);
    expect(trace).toContainEqual(expect.objectContaining({ profile: fallback.id, task: 'read', fallback: true }));
    expect(JSON.stringify(trace)).not.toContain(keyA); expect(JSON.stringify(trace)).not.toContain(keyB);
    primaryStatus = 401; received.length = 0;
    await expect(run()).rejects.toThrow('401'); expect(received).toHaveLength(1);
    expect(fs.readFileSync(path.join(store.dir, 'scenes/s01/prose.md')).equals(before)).toBe(true);
    const archive = createArchive(library, { book }, 'Portable connections');
    const decoded = Object.values(verifyArchive(archive.bytes).objects).map(b => Buffer.from(b, 'base64').toString('utf8')).join('\n');
    expect(decoded).not.toContain(keyA); expect(decoded).not.toContain(keyB); expect(decoded).not.toContain(url); expect(decoded).toContain(primary.id);
    const foreignHome = temp(), foreign = new BookLibrary(foreignHome);
    try {
      await restoreArchive(foreign, archive.bytes); process.env.QUILLGON_BOOK_HOME = foreignHome;
      const copy = GraphStore.open(foreign.book(book).dir, { noIndex: true });
      try { await expect(createSuite(copy).read(input)).rejects.toThrow('unavailable on this device'); }
      finally { copy.close(); }
      expect(received).toHaveLength(1);
    } finally { foreign.close(); }
  } finally {
    mock.close(); device.close(); store.close(); library.close();
    if (beforeHome === undefined) delete process.env.QUILLGON_BOOK_HOME; else process.env.QUILLGON_BOOK_HOME = beforeHome;
    if (beforeOffline === undefined) delete process.env.QUILLGON_OFFLINE; else process.env.QUILLGON_OFFLINE = beforeOffline;
  }
}, 60_000);
