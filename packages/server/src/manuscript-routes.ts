import { isLifeBook, analyseImpact, recordEdit, sceneOrder, type Change } from '@quillgon/core';
import { sceneDetail } from './snapshot.js';
import { type RegisterRoute, HttpError } from './routes.js';

export function registerManuscriptRoutes(r: RegisterRoute) {
  // --- scenes
  r('GET', '/api/scenes/:id', ({ engine, params }) => sceneDetail(engine.store, params.id));
  r('PUT', '/api/scenes/:id/card', async ({ engine, params, body }) => {
    const before = structuredClone(engine.store.scene(params.id).card);
    // In a life story the prose is the truth and the card describes it: a card edit never makes the prose stale.
    const entry = engine.store.saveCard({ ...body.card, id: params.id }, { adoptIntoProse: engine.store.book.kind !== 'novel' });
    const change: Change = { kind: 'card', scene: params.id, before, after: entry.card };
    const impact = analyseImpact(engine.store.project, change, engine.store.index);
    return { scene: sceneDetail(engine.store, params.id), change, impact };
  });
  r('PUT', '/api/scenes/:id/prose', ({ engine, params, body }) => {
    const before = engine.store.scene(params.id).prose?.body;
    engine.store.saveProse(params.id, String(body.body ?? ''), 'author');
    // The author's own words are the source in a life story: nothing to read back.
    if (engine.store.book.kind !== 'novel') engine.store.markInSync(params.id);
    // Every hand edit teaches the style sheet (see style-learn.ts).
    if (before) recordEdit(engine.store, params.id, before, String(body.body ?? ''));
    return sceneDetail(engine.store, params.id);
  });
  r('POST', '/api/scenes/:id/status', async ({ engine, params, body }) => {
    engine.store.setSceneStatus(params.id, { ...(body.status ? { status: body.status } : {}), ...(body.lock ? { lock: body.lock } : {}) });
    await engine.store.commit(`${params.id}: ${[body.status, body.lock && `lock ${body.lock}`].filter(Boolean).join(', ')}`);
    return sceneDetail(engine.store, params.id);
  });
  r('POST', '/api/scenes/:id/review-characters', async ({engine,params,body}) => {
    await engine.store.acknowledgeProfileReview(params.id,body.basis);
    return sceneDetail(engine.store,params.id);
  });
  r('POST', '/api/scenes/:id/mark-in-sync', ({ engine, params }) => (engine.store.markInSync(params.id), sceneDetail(engine.store, params.id)));
  r('POST', '/api/scenes/:id/write', ({ engine, params, server }) => server.job('write', (progress) => engine.pipeline.writeScene(params.id, { progress }).then((r) => ({ words: r.words, contradictions: r.extraction.contradictions, style: r.style }))));
  r('POST', '/api/scenes/:id/regenerate', ({ engine, params, body, server }) => server.job('regenerate', () => engine.pipeline.regenerate(params.id, body.mode === 'fresh' ? 'fresh' : 'minimal', body.change)));
  r('POST', '/api/scenes/:id/accept-prose', ({ engine, params, body, server }) =>
    server.job('accept-prose', async () => {
      // A true book's facts live in its stories, not in an extractor's reading of the prose.
      if (isLifeBook(engine.store.project.book)) {
        engine.store.saveProse(params.id, String(body.body), 'generated');
        engine.store.markInSync(params.id);
        await engine.store.commit(`Clean up ${params.id}`);
        return { contradictions: [] };
      }
      const ex = await engine.pipeline.acceptProse(params.id, String(body.body));
      return { contradictions: ex.contradictions };
    }),
  );
  r('POST', '/api/scenes/:id/reconcile', ({ engine, params, server }) =>
    server.job('reconcile', async () => {
      const r = await engine.pipeline.reconcileProseEdit(params.id);
      return { presentationOnly: r.presentationOnly, diff: r.extraction.diff, contradictions: r.extraction.contradictions, proposedCard: r.extraction.proposedCard };
    }),
  );
  r('POST', '/api/scenes/:id/accept-facts', async ({ engine, params }) => {
    const change = engine.pipeline.acceptProseFacts(params.id);
    const ripple = await engine.startRipple(change);
    return { ripple: ripple.data };
  });
  r('POST', '/api/scenes/:id/style', ({ engine, params, server }) =>
    server.job('style', async (progress) => {
      const { runStylePasses, truthGuard } = await import('@quillgon/core');
      const s = engine.store.scene(params.id);
      if (!s.prose) throw new Error('no prose yet');
      const p = engine.store.project;
      // A true book's cleanup may only cut or reword what the author said.
      const out = await runStylePasses(engine.store, engine.agents, params.id, s.prose.body, progress, isLifeBook(p.book) ? { voice: false, truth: truthGuard(p, s.card.stories ?? []) } : {});
      return { before: s.prose.body, after: out.prose, report: out.report };
    }),
  );
  r('POST', '/api/scenes', async ({ engine, body }) => {
    const p = engine.store.project;
    const max = Math.max(0, ...[...p.scenes.keys()].map((id) => Number(id.replace(/\D+/g, '')) || 0));
    const id = body.id ?? `s${String(max + 1).padStart(p.scenes.size >= 99 ? 3 : 2, '0')}`;
    const pov = body.pov ?? [...p.characters.keys()][0];
    if (!pov) throw new HttpError(400, 'add a character first');
    engine.store.saveCard({ id, title: body.title ?? 'New scene', pov, location: body.location ?? p.locations.locations[0]?.id ?? 'somewhere', characters: [pov] });
    const st = structuredClone(p.structure);
    const ch = st.acts.flatMap((a) => a.chapters).find((c) => c.id === body.chapter) ?? st.acts[0]?.chapters[0];
    if (ch) {
      const at = body.after ? ch.scenes.indexOf(body.after) + 1 : ch.scenes.length;
      ch.scenes.splice(at, 0, id);
      engine.store.saveStructure(st);
    }
    await engine.store.commit(`Add scene ${id}`);
    return { id };
  });
  r('DELETE', '/api/scenes/:id', async ({ engine, params, query }) => {
    const orderBefore = sceneOrder(engine.store.project);
    const card = structuredClone(engine.store.scene(params.id).card);
    const states = engine.store.deleteScene(params.id);
    const change: Change = { kind: 'delete-scene', scene: params.id, card, orderBefore, states };
    if (query.get('ripple') === '1') return { ripple: (await engine.startRipple(change)).data };
    await engine.store.commit(`Delete scene ${params.id}`);
    return { impact: analyseImpact(engine.store.project, change, engine.store.index) };
  });

  // --- structure (reorder)
  r('PUT', '/api/structure', ({ engine, body }) => {
    const before = sceneOrder(engine.store.project);
    engine.store.saveStructure(body.structure);
    const after = sceneOrder(engine.store.project);
    const change: Change = { kind: 'reorder', before, after };
    const changed = before.join() !== after.join();
    return { change: changed ? change : null, impact: changed ? analyseImpact(engine.store.project, change, engine.store.index) : null };
  });

  // --- other entities
  r('PUT', '/api/threads/:id', ({ engine, params, body }) => {
    const before = engine.store.project.threads.get(params.id) ?? null;
    const after = engine.store.saveThread({ ...body.thread, id: params.id });
    const change: Change = { kind: 'thread', before, after };
    return { change, impact: analyseImpact(engine.store.project, change, engine.store.index) };
  });
  r('DELETE', '/api/threads/:id', ({ engine, params }) => {
    const before = engine.store.project.threads.get(params.id) ?? null;
    engine.store.deleteThread(params.id);
    return { change: { kind: 'thread', before, after: null } };
  });
  r('PUT', '/api/plot-points/:id', ({ engine, params, body }) => {
    const before = engine.store.project.plotPoints.get(params.id) ?? null;
    const after = engine.store.savePlotPoint({ ...body.plotPoint, id: params.id });
    const change: Change = { kind: 'plot', before, after };
    return { change, impact: analyseImpact(engine.store.project, change, engine.store.index) };
  });
  r('DELETE', '/api/plot-points/:id', ({ engine, params }) => (engine.store.deletePlotPoint(params.id), { ok: true }));
  r('PUT', '/api/characters/:id', ({ engine, params, body }) => {
    const prev = engine.store.project.characters.get(params.id);
    engine.store.saveCharacter({ bio: { ...(prev?.bio ?? {}), ...body.bio, id: params.id }, voice: body.voice ?? prev?.voice });
    const field = body.voice && prev && JSON.stringify(body.voice) !== JSON.stringify(prev.voice) ? 'voice' : 'bio';
    const change: Change = { kind: 'character', character: params.id, field };
    return { change, impact: prev ? analyseImpact(engine.store.project, change, engine.store.index) : null };
  });
  r('PUT', '/api/characters/:id/state/:scene', ({ engine, params, body }) => {
    const change = engine.editState(params.id, params.scene, body.snapshot);
    return { change, impact: analyseImpact(engine.store.project, change, engine.store.index) };
  });
  r('PUT', '/api/intent', async ({ engine, body }) => (engine.store.saveIntent({ ...engine.store.project.intent, ...body.intent }), await engine.store.commit('Edit intent'), { ok: true }));
  r('PUT', '/api/book', async ({ engine, body }) => (engine.store.saveBook({ ...engine.store.book, ...body.book }), await engine.store.commit('Edit book settings'), { ok: true }));
  r('PUT', '/api/style', async ({ engine, body }) => {
    engine.store.saveStyle(body);
    if (typeof body.humaniser === 'string') engine.store.saveHumaniser(body.humaniser);
    await engine.store.commit('Edit style');
    return { ok: true };
  });
  r('POST', '/api/commit', async ({ engine, body }) => ({ hash: await engine.store.commit(body.message || 'Checkpoint') }));
}
