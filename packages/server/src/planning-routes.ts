import { Engine } from '@quillgon/core';
import { type RegisterRoute } from './routes.js';

export function registerPlanningRoutes(r: RegisterRoute) {
  // --- pipeline
  const pl = (e: Engine) => e.pipeline;
  r('GET', '/api/pipeline', ({ engine }) => {
    const P = pl(engine).proposals;
    return {
      stage: engine.store.book.stage,
      interview: P.get('interview'),
      structures: P.get('structures'),
      cast: P.get('cast'),
      structureCritiques: P.get('structure-critiques'),
      cards: Object.fromEntries(P.list().filter((n) => n.startsWith('cards-')).map((n) => [n.slice(6), P.get(n)])),
      extractions: P.list().filter((n) => n.startsWith('extract-')).map((n) => n.slice(8)),
    };
  });
  r('POST', '/api/pipeline/interview', ({ engine, body, server }) => server.job('interview', () => pl(engine).interview(body.premise, body.answers ?? [])));
  r('POST', '/api/pipeline/approve-intent', ({ engine, body }) => pl(engine).approveIntent(body.intent));
  r('POST', '/api/pipeline/pin-plot-point', async ({ engine, body }) => {
    const pp = pl(engine).pinPlotPoint(body.plotPoint);
    await engine.store.commit(`Pin plot point ${pp.id}`);
    return pp;
  });
  r('POST', '/api/pipeline/propose-plot-points', ({ engine, server }) => server.job('plot-points', () => pl(engine).proposePlotPoints()));
  r('POST', '/api/pipeline/accept-plot-point', ({ engine, body }) => pl(engine).acceptPlotPoint(body.id, body.edits ?? {}));
  r('POST', '/api/pipeline/reject-plot-point', ({ engine, body }) => (pl(engine).rejectPlotPoint(body.id), { ok: true }));
  r('POST', '/api/pipeline/finish-plot-points', async ({ engine }) => (await pl(engine).finishPlotPoints(), { ok: true }));
  r('POST', '/api/pipeline/propose-structures', ({ engine, body, server }) => server.job('structures', () => pl(engine).proposeStructures({ more: !!body.more })));
  r('POST', '/api/pipeline/pick-structure', async ({ engine, body }) => pl(engine).pickStructure(Number(body.index)));
  r('POST', '/api/pipeline/propose-cards', ({ engine, body, server }) => server.job('cards', () => pl(engine).proposeCards(body.chapter)));
  r('POST', '/api/pipeline/pick-cards', async ({ engine, body }) => ({ scenes: await pl(engine).pickCards(body.chapter, Number(body.index)) }));
  r('POST', '/api/pipeline/default-cards', ({ engine, server }) => server.job('cards', (progress) => pl(engine).defaultCards(progress)));
  r('POST', '/api/pipeline/write-chapter', ({ engine, body, server }) => server.job('write', (progress) => pl(engine).writeChapter(body.chapter, { progress }).then((r) => r.map((x) => ({ scene: x.scene, words: x.words, contradictions: x.extraction.contradictions.length })))));
  r('POST', '/api/pipeline/write-all', ({ engine, server }) =>
    server.job('write', async (progress) => {
      const out: { scene: string; words: number }[] = [];
      for (const ch of pl(engine).chapters()) {
        if (ch.scenes.every((s) => engine.store.scene(s).prose)) continue;
        for (const r of await pl(engine).writeChapter(ch.id, { progress })) out.push({ scene: r.scene, words: r.words });
      }
      return out;
    }),
  );
  r('POST', '/api/pipeline/approve', async ({ engine, body }) => (pl(engine).approve(body.scenes), await engine.store.commit(`Approve ${body.scenes.join(', ')}`), { ok: true }));
}
