import { draftPlan, draftWork } from './activity.js';
import { Engine } from '@quillgon/core';
import { type RegisterRoute } from './routes.js';

export function registerPlanningRoutes(r: RegisterRoute) {
  // --- pipeline
  const pl = (e: Engine) => e.pipeline;
  r('GET', '/api/pipeline', ({ engine }) => {
    const P = pl(engine).proposals;
    return {
      stage: engine.store.book.stage,
      interview: pl(engine).currentInterview(),
      structures: P.get('structures'),
      cast: P.get('cast'),
      structureCritiques: P.get('structure-critiques'),
      cards: Object.fromEntries(P.list().filter((n) => n.startsWith('cards-')).map((n) => [n.slice(6), P.get(n)])),
      extractions: P.list().filter((n) => n.startsWith('extract-')).map((n) => n.slice(8)),
    };
  });
  r('POST', '/api/pipeline/interview', ({ engine, body, server }) => server.job('interview', () => pl(engine).interview(body.premise, body.answers ?? [])));
  r('POST', '/api/pipeline/interview-options', ({ engine, server }) => server.job('interview suggestions', () => pl(engine).suggestInterviewAnswers()));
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
  r('POST', '/api/pipeline/pick-structure', async ({ engine, body }) => pl(engine).pickStructure(Number(body.index), body.forecasts));
  r('PUT', '/api/pipeline/chapters/:id/forecast', ({engine,params,body}) =>
    pl(engine).setChapterForecast(params.id, body.forecast, body.scene));
  r('POST', '/api/pipeline/propose-cards', ({ engine, body, server }) => server.job('cards', () => pl(engine).proposeCards(body.chapter)));
  r('POST', '/api/pipeline/pick-cards', async ({ engine, body }) => ({ scenes: await pl(engine).pickCards(body.chapter, Number(body.index)) }));
  r('POST', '/api/pipeline/default-cards', ({ engine, server }) => server.job('cards', (progress) => pl(engine).defaultCards(progress)));
  r('POST', '/api/pipeline/write-chapter', ({ engine, body, server }) =>
    server.job('write', draftWork(engine), { plan: draftPlan(engine, String(body.chapter)) }));
  r('POST', '/api/pipeline/write-all', ({ engine, server }) =>
    server.job('write', draftWork(engine), { plan: draftPlan(engine) }));
  r('POST', '/api/pipeline/approve', async ({ engine, body }) => (pl(engine).approve(body.scenes), await engine.store.commit(`Approve ${body.scenes.join(', ')}`), { ok: true }));
}
