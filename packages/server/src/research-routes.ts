import { Engine } from '@quillgon/core';
import { type RegisterRoute, HttpError, pick } from './routes.js';

export function registerResearchRoutes(r: RegisterRoute) {
  // ---------------------------------------------------------------- research (any book)
  const researchView = (e: Engine) => ({
    library: e.store.project.research,
    runs: e.store.listResearchRuns().slice(0, 12).map((x) => ({ id: x.id, brief: x.brief, depth: x.depth, started: x.started, ended: x.ended, status: x.status, searches: x.searches, cost_usd: x.cost_usd, found: x.found })),
    can: e.research.canSearch(),
    estimate: { quick: e.research.estimate('quick'), deep: e.research.estimate('deep') },
  });
  r('GET', '/api/research', ({ engine }) => researchView(engine));
  r('GET', '/api/research/runs/:id', ({ engine, params }) => engine.store.readResearchRun(params.id) ?? { id: params.id, missing: true });
  r('POST', '/api/research/run', ({ engine, body, server }) => {
    const depth = body.depth === 'deep' ? 'deep' : 'quick';
    const stop = new AbortController();
    server.researchStop = stop;
    return server.job('research', (progress) =>
      engine.research.run({ brief: typeof body.brief === 'string' ? body.brief : undefined, depth, signal: stop.signal, progress: (line) => progress('Researching', line) }).finally(() => {
        if (server.researchStop === stop) server.researchStop = null;
      }),
    );
  });
  r('POST', '/api/research/stop', ({ server }) => (server.researchStop?.abort(), { ok: true }));
  r('POST', '/api/research/material', ({ engine, body, server }) => {
    const file = String(body.file ?? '');
    const text = String(body.text ?? '');
    if (!text.trim()) throw new HttpError(400, 'The file is empty');
    return server.job('material', (progress) => (progress('Reading your material', file), engine.research.addMaterial(file, text)));
  });
  r('DELETE', '/api/research/material/:file', async ({ engine, params }) => (engine.research.removeMaterial(params.file), await engine.store.commit(`Research: remove ${params.file}`), researchView(engine)));
  r('PUT', '/api/research/evidence/:id', async ({ engine, params, body }) => {
    engine.research.setEvidence(params.id, pick(body, ['status', 'as_of', 'jurisdiction', 'claim']));
    await engine.store.commit('Research: evidence');
    return researchView(engine);
  });
  r('PUT', '/api/research/comps/:id', async ({ engine, params, body }) => {
    engine.research.setComp(params.id, pick(body, ['status', 'difference', 'shelf']));
    await engine.store.commit('Research: the shelf');
    return researchView(engine);
  });
  r('PUT', '/api/research/gaps/:id', async ({ engine, params, body }) => {
    if (!['open', 'queued', 'covered', 'dismissed'].includes(body.status)) throw new HttpError(400, 'status must be open, queued, covered or dismissed');
    engine.research.setGap(params.id, body.status);
    await engine.store.commit(body.status === 'queued' ? 'Research: ask in the next session' : 'Research: questions');
    return researchView(engine);
  });
  r('PUT', '/api/research/positioning', async ({ engine, body }) => (engine.research.setPositioning(String(body.text ?? '')), await engine.store.commit('Research: positioning'), researchView(engine)));

  r('PUT', '/api/questions', async ({ engine, body }) => (engine.store.saveQuestions({ questions: body.questions }), await engine.store.commit('Edit questions'), engine.store.project.questions));
  r('PUT', '/api/notebook', async ({ engine, body }) => (engine.store.saveNotebook({ ...engine.store.project.notebook, ...body.notebook }), await engine.store.commit('Edit the ghostwriter’s notebook'), engine.store.project.notebook));
  r('PUT', '/api/stories/:id', async ({ engine, params, body }) => {
    const st = engine.store.saveStory({ ...(engine.store.project.stories.get(params.id) ?? {}), ...body.story, id: params.id });
    await engine.store.commit(`Story: ${st.title}`);
    return st;
  });
  r('DELETE', '/api/stories/:id', async ({ engine, params }) => (engine.store.deleteStory(params.id), await engine.store.commit(`Remove story ${params.id}`), { ok: true }));
}
