import { randomUUID } from 'node:crypto';
import { applyExtraction, cardHash, paths, proseHash, runExtraction, withRunTrace, type Engine, type ExtractionResult } from '@quillgon/core';
import { RunJournal, StopRun, runSummary, type DraftStep, type RunRecord } from './run-journal.js';
import { HttpError, type RegisterRoute } from './routes.js';
import { withLibrary } from './library.js';

type Progress = (stage: string, detail?: string) => void;
export type JobWork = (progress: Progress, journal: RunJournal, run: RunRecord) => Promise<unknown>;
export interface JobOptions { queue?: boolean; plan?: RunRecord['plan']; resume?: RunRecord }
interface Active { journal: RunJournal; run: RunRecord }
const status = (run: RunRecord) => ({ ...runSummary(run), result: run.result });

export class Activity {
  private active = new Map<string, Active>();
  private locations = new Map<string, RunJournal>();
  hasActive(name: string) { return [...this.active.values()].some(a => a.run.name === name); }
  find(id: string, current: RunJournal | null) {
    const run = this.active.get(id)?.run ?? current?.get(id) ?? this.locations.get(id)?.get(id);
    return run ? status(run) : null;
  }
  create(journal: RunJournal, name: string, queued: boolean, opts: JobOptions, work: JobWork, notify: (data: unknown) => void) {
    const run: RunRecord = opts.resume ?? { id: 'run-' + randomUUID(), book: journal.book, name, state: 'running',
      started: Date.now(), updated: Date.now(), stage: '', detail: '', history: [], calls: 0, plan: opts.plan };
    if (this.active.has(run.id)) throw new HttpError(409, 'This run is already active.');
    journal.claim(run.id);
    this.active.set(run.id, { run, journal }); this.locations.set(run.id, journal);
    run.state = 'running'; delete run.error; delete run.requested;
    const mark = (stage: string, detail = '') => { journal.event(run, stage, detail); notify(status(run)); };
    const check = () => { if (run.requested) throw new StopRun(run.requested === 'pause' ? 'paused' : 'cancelled'); };
    const progress = (stage: string, detail = '') => { mark(stage, detail); check(); };
    mark(queued ? 'queued' : opts.resume ? 'resuming' : 'starting', queued ? 'Waiting for the current job to finish' : '');
    const execute = async () => {
      try {
        check(); if (queued) progress('starting');
        run.result = await withRunTrace({ check, start: ctx => journal.call(run, ctx) }, () => work(progress, journal, run));
        run.state = 'done'; mark('done', 'Completed');
      } catch (e) {
        run.state = e instanceof StopRun ? e.state : 'error';
        run.error = (e as Error).message; journal.save(run); mark(run.state, run.error ?? '');
      } finally { this.active.delete(run.id); journal.release(run.id); }
    };
    return { id: run.id, execute };
  }
  stop(journal: RunJournal, id: string, action: 'pause' | 'cancel') {
    const item = this.active.get(id);
    if (!item || item.journal.dir !== journal.dir) throw new HttpError(409, 'This run has already stopped.');
    if (action === 'pause' && !item.run.plan) throw new HttpError(409, 'Only checkpointed work can be paused.');
    item.run.requested = action; journal.event(item.run, item.run.stage, 'Requested ' + action + ' at the next safe point.');
    return status(item.run);
  }
}

export const journalFor = (engine: Engine) => new RunJournal(engine.store.dir, engine.store.book.book_id ?? '');
export function draftPlan(engine: Engine, chapter?: string): NonNullable<RunRecord['plan']> {
  const chapters = engine.pipeline.chapters().filter(c => !chapter || c.id === chapter);
  if (chapter && !chapters.length) throw new Error('Unknown chapter ' + chapter);
  return { kind: 'draft-scenes', steps: chapters.flatMap(ch => ch.scenes.filter(id => !engine.store.scene(id).prose).map(scene =>
    ({ scene, chapter: ch.id, basis: cardHash(engine.store.scene(scene).card), state: 'pending' as const }))) };
}

export function draftWork(engine: Engine): JobWork {
  return async (progress, journal, run) => {
    const store = engine.store, plan = run.plan!;
    for (const step of plan.steps) {
      if (step.state === 'done') continue;
      const scene = store.scene(step.scene);
      const guard = (requireDraft: boolean) => {
        const current = store.scene(step.scene);
        if (cardHash(current.card) !== step.basis || current.card.lock === 'prose' || current.card.lock === 'both' ||
          !engine.pipeline.chapters().find(c => c.id === step.chapter)?.scenes.includes(step.scene))
          throw new Error('The card or placement of ' + step.scene + ' changed. Its current draft has been preserved.');
        if (requireDraft ? !current.prose || proseHash(current.prose.body) !== step.draft : !!current.prose)
          throw new Error('The manuscript changed at ' + step.scene + '. Review the current text before continuing.');
      };
      progress('scene', step.scene);
      const saveExtraction = (ex: ExtractionResult) => { guard(true); journal.saveExtraction(run, step, ex); };
      let contradictions: number;
      if (step.state === 'running' && scene.prose) {
        guard(true);
        if (scene.prose.meta.last_extracted !== step.draft || scene.facts?.extracted_from !== step.draft) {
          progress('extract', 'Finishing the saved draft of ' + step.scene);
          const ex = step.extraction ? journal.readExtraction(run, step) : await runExtraction(store, engine.agents, step.scene);
          saveExtraction(ex); applyExtraction(store, ex);
        }
        contradictions = scene.facts?.contradictions.length ?? 0;
        await store.commit('Finish recovered draft ' + step.scene);
      } else {
        guard(false); step.state = 'running'; journal.save(run);
        const result = await engine.pipeline.writeScene(step.scene, { beforeSave: () => guard(false), beforeApply: saveExtraction,
          progress: (stage, detail) => {
            if (stage === 'extract' && store.scene(step.scene).prose) {
              step.draft = proseHash(store.scene(step.scene).prose!.body); journal.save(run);
            }
            progress(stage, detail);
          } });
        contradictions = result.extraction.contradictions.length;
      }
      step.state = 'done'; step.words = store.scene(step.scene).prose!.meta.word_count; step.contradictions = contradictions;
      journal.event(run, 'checkpoint', 'Saved ' + step.scene);
    }
    engine.pipeline.finishDraft();
    await store.commit('Finish manuscript draft', { files: [paths.book] });
    return plan.steps.map((s: DraftStep) => ({ scene: s.scene, words: s.words, contradictions: s.contradictions }));
  };
}

export function registerActivityRoutes(route: RegisterRoute, home: () => string) {
  route('GET', '/api/jobs/:id', ({ engine, params, server }) => {
    const known = server.activity.find(params.id, engine ? journalFor(engine) : null);
    if (known) return known;
    return withLibrary(home(), library => {
      for (const book of library.view().books) {
        const run = new RunJournal(book.dir, book.id).get(params.id);
        if (run && run.book === book.id) return status(run);
      }
      return { id: params.id, state: 'gone' };
    });
  }, true);
  route('GET', '/api/activity', ({ engine }) => journalFor(engine).list());
  route('GET', '/api/activity/:id', ({ engine, params }) => {
    const journal = journalFor(engine), run = journal.get(params.id);
    if (!run) throw new HttpError(404, 'Unknown run.');
    return { ...run, calls: journal.calls(run.id) };
  });
  route('GET', '/api/activity/:id/calls/:number', ({ engine, params }) => {
    const receipt = journalFor(engine).calls(params.id, Number(params.number))[0];
    if (!receipt) throw new HttpError(404, 'Unknown call.');
    return receipt;
  });
  route('POST', '/api/activity/:id/control', ({ engine, params, body, server }) => {
    const journal = journalFor(engine), run = journal.get(params.id);
    if (!run) throw new HttpError(404, 'Unknown run.');
    if (body.action === 'dismiss' && run.state !== 'running') {
      run.dismissed = true; journal.event(run, 'dismissed', 'Dismissed by the author.'); return runSummary(run);
    }
    if (run.book !== journal.book) throw new HttpError(409, 'This receipt belongs to the original book.');
    if (body.action === 'resume' && runSummary(run).resumable) return server.job(run.name, draftWork(engine), { resume: run });
    if (body.action === 'pause' || body.action === 'cancel') return server.activity.stop(journal, run.id, body.action);
    throw new HttpError(409, 'This action is unavailable for the current run.');
  });
}
