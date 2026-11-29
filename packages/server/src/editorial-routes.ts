import { Engine, readerMarkdown, type ReaderReport, type StructureAlternative } from '@quillgon/core';
import { type RegisterRoute, HttpError } from './routes.js';
import { editorialCatalog,runEditorial,inspectEditorial,findingAction,SceneCard } from '@quillgon/core';
import { procedures,editProcedure } from '@quillgon/core';

export function registerEditorialRoutes(r: RegisterRoute) {
  r('GET','/api/procedures',({engine})=>procedures(engine.store));
  r('PUT','/api/procedures',({engine,body})=>editProcedure(engine.store,body));
  r('GET','/api/editorial',({engine})=>editorialCatalog(engine.store.dir));
  r('POST','/api/editorial',({engine,body,server})=>server.job('editorial report',progress=>runEditorial(engine,body,progress)));
  r('GET','/api/editorial/:id',({engine,params})=>inspectEditorial(engine.store,params.id));
  r('POST','/api/editorial/:id/findings/:fid',({engine,params,body})=>findingAction(engine.store,params.id,params.fid,body));
  r('PUT','/api/editorial/scene/:id/narration',async({engine,params,body})=>{
    const s=engine.store.scene(params.id),narration=SceneCard.shape.narration.parse(body);
    engine.store.saveCard({...s.card,narration});await engine.store.commit('Set scene narration · '+s.card.title);return {narration};
  });
  // --- plan-level critics
  r('POST', '/api/critique', ({ engine, server }) => server.job('critique', () => engine.critique()));
  r('GET', '/api/reports/critique', ({ engine }) => JSON.parse(engine.store.readReport('critique-latest.json') ?? 'null'));
  r('POST', '/api/pipeline/critique-structures', ({ engine, server }) =>
    server.job('critique', async () => {
      const alts = engine.pipeline.proposals.get<{ alternatives: StructureAlternative[] }>('structures')?.alternatives ?? [];
      const critiques = await engine.critiqueAlternatives(alts);
      engine.pipeline.proposals.set('structure-critiques', critiques);
      return critiques;
    }),
  );
  r('POST', '/api/scenes/:id/predictability', ({ engine, params, server }) => server.job('predictability', () => engine.predictability(params.id)));

  // --- idea → premise (Spark)
  const idea = (e: Engine) => e.ideation;
  r('GET', '/api/idea', ({ engine }) => idea(engine).board);
  r('POST', '/api/idea/start', ({ engine, body }) => idea(engine).start(String(body.seed ?? ''), String(body.genre ?? '')));
  r('POST', '/api/idea/diverge', ({ engine, body, server }) => server.job('diverge', () => idea(engine).diverge({ kinds: body.kinds, personas: body.personas })));
  r('POST', '/api/idea/trope', ({ engine, body }) => {
    if (body.book !== engine.store.book.book_id) throw new HttpError(409, 'The open book changed. Reload the Idea board.');
    if (typeof body.trope !== 'string' || !body.trope.trim() || (body.choice !== null && !['keep','twist','avoid'].includes(body.choice)) || typeof body.note !== 'string')
      throw new HttpError(400, 'Choose a trope and a valid direction.');
    return idea(engine).setTrope(body.trope, body.choice, body.note);
  });
  r('POST', '/api/idea/mark', ({ engine, body }) => idea(engine).mark(body.id, body.status));
  r('POST', '/api/idea/own', ({ engine, body }) => idea(engine).addOwn(String(body.text), body.kind));
  r('POST', '/api/idea/expand', ({ engine, body, server }) => server.job('expand', () => idea(engine).expand(body.step)));
  r('POST', '/api/idea/choose', ({ engine, body }) => idea(engine).choose(body.step, String(body.text)));
  r('POST', '/api/idea/update', ({ engine, body }) => idea(engine).update(body.patch ?? {}));
  r('POST', '/api/idea/talk', ({ engine, body, server }) => server.job('talk', () => idea(engine).talk(String(body.message ?? ''), body.focus ? String(body.focus) : null)));
  r('POST', '/api/idea/talk/undo', ({ engine, body }) => idea(engine).undoTalk(Number(body.turn)));
  r('POST', '/api/idea/talk/clear', ({ engine }) => idea(engine).clearTalk());
  r('POST', '/api/idea/finish', async ({ engine }) => idea(engine).finish());
  r('POST', '/api/idea/skip', async ({ engine }) => {
    if (engine.store.book.stage === 'idea') engine.store.updateBook({ stage: 'intent' });
    await engine.store.commit('Skip the idea stage');
    return { ok: true };
  });

  // --- quality
  r('POST', '/api/quality/reader', ({ engine, body, server }) => server.job('reader', (progress) => engine.reader({ act: body.act, mode: body.mode === 'outline' ? 'outline' : 'prose', progress })));
  r('POST', '/api/quality/continuity', ({ engine, body, server }) => server.job('continuity', (progress) => engine.continuity({ model: body.model !== false, progress })));
  r('POST', '/api/quality/voice', async ({ engine }) => engine.voice());
  r('GET', '/api/reports/reader', ({ engine }) =>
    engine.store
      .listReports('reader-')
      .filter((f) => f.endsWith('.json'))
      .reverse()
      .map((f) => {
        const r = JSON.parse(engine.store.readReport(f)!) as ReaderReport;
        return { id: r.id, ran_at: r.ran_at, scope: r.scope, mean: r.mean_engagement, scenes: r.scenes.length };
      }),
  );
  r('GET', '/api/reports/reader/:id', ({ engine, params }) => {
    const t = engine.store.readReport(`reader-${params.id}.json`);
    if (!t) throw new HttpError(404, 'no such report');
    return JSON.parse(t);
  });
  r('GET', '/api/reports/reader/:id/markdown', ({ engine, params }) => ({ markdown: readerMarkdown(JSON.parse(engine.store.readReport(`reader-${params.id}.json`)!)) }));
  r('GET', '/api/reports/voice', ({ engine }) => JSON.parse(engine.store.readReport('voice-latest.json') ?? 'null'));
  r('GET', '/api/reports/inconsistencies', ({ engine }) => ({ markdown: engine.store.readReport('known-inconsistencies.md') ?? '' }));
  r('GET', '/api/estimate', ({ engine }) => engine.estimate());
}
