import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { approvedEdition, BookLibrary, createArchive, Engine, GraphStore, restoreArchive } from '@quillgon/core';
import { OfflineSuite } from '@quillgon/agents';
import { copyFixture } from '../../core/test/helpers.js';
import { NovelServer } from '../src/index.js';
import { RunJournal } from '../src/run-journal.js';
import { Activity, draftPlan, draftWork, journalFor } from '../src/activity.js';

it('recovers a killed drafting run from its exact saved scene and reopens its individual calls after archive restore', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-run-')), dir = copyFixture();
  const store = GraphStore.open(dir, { noIndex: true });
  await store.repo.init(); await store.checkpoint('Fixture');
  const library = new BookLibrary(home), book = library.register(store);
  for (const id of ['s01','s02']) fs.unlinkSync(path.join(dir, 'scenes', id, 'prose.md'));
  const priorEdition = approvedEdition(dir); store.close();
  const token = 'fixture-token';
  const child = fork(fileURLToPath(new URL('./fixtures/interrupted-run.ts', import.meta.url)), [dir, 's02'], {
    execArgv: ['--import', 'tsx'], env: { ...process.env, QUILLGON_OFFLINE: '1', QUILLGON_BOOK_HOME: home }, silent: true,
  });
  let port = 0;
  type Details = { plan: { steps: { state: string }[] }; calls: { agent: string; seq: number }[] };
  const api = async <T = unknown>(method: string, endpoint: string, body?: unknown): Promise<T> => {
    const response = await fetch('http://127.0.0.1:' + port + '/api' + endpoint, { method,
      headers: { 'content-type': 'application/json', 'x-quillgon-token': token }, body: body ? JSON.stringify(body) : undefined });
    const result = await response.json();
    if (!response.ok) throw new Error((result as { error: string }).error);
    return result as T;
  };
  const oldOffline = process.env.QUILLGON_OFFLINE, oldHome = process.env.QUILLGON_BOOK_HOME;
  let second: NovelServer | undefined;
  try {
    const exited = once(child, 'exit');
    const [ready] = await Promise.race([once(child, 'message'), exited.then(() => { throw new Error('Fixture process exited before opening the book.'); })]);
    port = ready.port;
    const stopped = once(child, 'message');
    const { job } = await api<{ job: string }>('POST', '/pipeline/write-chapter', { chapter: 'ch-1' });
    expect((await stopped)[0].stage).toBe('draft-saved');
    child.kill('SIGKILL'); await exited;
    const draft = fs.readFileSync(path.join(dir, 'scenes/s02/prose.md'), 'utf8');
    process.env.QUILLGON_OFFLINE = '1'; process.env.QUILLGON_BOOK_HOME = home;
    second = new NovelServer({ token }); port = await second.listen(0);
    expect(await api('GET', '/jobs/' + job)).toMatchObject({ state: 'interrupted', completed: 1, total: 2 });
    second.open(dir);
    const interrupted = await api<Details>('GET', '/activity/' + job);
    expect(interrupted.plan.steps.map((s: { state: string }) => s.state)).toEqual(['done','running']);
    expect((await api<{ job: string }>('POST', '/activity/' + job + '/control', { action: 'resume' })).job).toBe(job);
    await expect.poll(async () => (await api<{ state: string }>('GET', '/jobs/' + job)).state, { timeout: 20_000 }).toBe('done');
    const complete = await api<Details>('GET', '/activity/' + job);
    expect(complete.plan.steps.every((s: { state: string }) => s.state === 'done')).toBe(true);
    expect(complete.calls.filter((c: { agent: string }) => c.agent === 'write')).toHaveLength(2);
    const first = complete.calls.find(c => c.agent === 'write')!;
    const receipt = await api('GET', '/activity/' + job + '/calls/' + first.seq);
    expect(receipt).toMatchObject({ agent: 'write', provider: 'offline', request: { card: { id: 's01' } } });
    expect(draft).toContain(second.engine!.store.scene('s02').prose!.body.slice(0, 48));
    expect(approvedEdition(dir)).toEqual(priorEdition);
    await expect(api('POST', '/activity/' + job + '/control', { action: 'resume' })).rejects.toThrow('unavailable');
    await api('POST', '/activity/' + job + '/control', { action: 'dismiss' });
    const fresh = new BookLibrary(fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-run-restore-')));
    try {
      await restoreArchive(fresh, createArchive(library, { book }, 'Completed activity').bytes);
      const restored = new RunJournal(fresh.book(book).dir, book);
      expect(restored.get(job)).toMatchObject({ state: 'done', dismissed: true });
      expect(restored.calls(job, first.seq)[0]).toEqual(receipt);
    } finally { fresh.close(); }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    second?.close(); library.close();
    if (oldOffline === undefined) delete process.env.QUILLGON_OFFLINE; else process.env.QUILLGON_OFFLINE = oldOffline;
    if (oldHome === undefined) delete process.env.QUILLGON_BOOK_HOME; else process.env.QUILLGON_BOOK_HOME = oldHome;
  }
}, 90_000);

it('pauses before drafting, preserves a concurrent author edit on resume, and can cancel queued work', async () => {
  const dir = copyFixture();
  fs.unlinkSync(path.join(dir, 'scenes/s01/prose.md'));
  const store = GraphStore.open(dir, { noIndex: true }), engine = new Engine(store, new OfflineSuite());
  const journal = journalFor(engine), activity = new Activity();
  try {
    const plan = draftPlan(engine, 'ch-1'), run = activity.create(journal, 'Write scenes', true, { plan }, draftWork(engine), () => {});
    activity.stop(journal, run.id, 'pause');
    await run.execute();
    expect(journal.get(run.id)?.state).toBe('paused');
    expect(engine.store.scene('s01').prose).toBe(null);
    engine.store.saveProse('s01', 'The author wrote this while the job was paused.', 'author');
    const resumed = activity.create(journal, 'Write scenes', false, { resume: journal.get(run.id)! }, draftWork(engine), () => {});
    await resumed.execute();
    expect(journal.get(run.id)).toMatchObject({ state: 'error', calls: 0 });
    expect(journal.get(run.id)?.error).toContain('manuscript changed');
    expect(engine.store.scene('s01').prose?.body).toBe('The author wrote this while the job was paused.');
    const cancel = activity.create(journal, 'Read', true, {}, async () => { throw new Error('Should never be called'); }, () => {});
    activity.stop(journal, cancel.id, 'cancel'); await cancel.execute();
    expect(journal.get(cancel.id)?.state).toBe('cancelled');
  } finally { store.close(); }
});
