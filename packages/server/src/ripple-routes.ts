import { analyseImpact, Engine, Ripple,readRippleTrace } from '@quillgon/core';
import { type RegisterRoute, HttpError } from './routes.js';

export function registerRippleRoutes(r: RegisterRoute) {
  // --- impact & ripples
  r('POST', '/api/impact', ({ engine, body }) => analyseImpact(engine.store.project, body.change, engine.store.index));
  r('POST', '/api/ripple/start', async ({ engine, body }) => (await engine.startRipple(body.change, body.options)).data);
  r('GET', '/api/ripple', ({ engine }) => Ripple.current(engine.store, engine.agents)?.data ?? null);
  r('GET', '/api/ripples', ({ engine }) => Ripple.list(engine.store).map((d) => ({ id: d.id, created: d.created, description: d.description, state: d.state, rounds: d.rounds.length })));
  r('GET', '/api/ripples/:id', ({ engine, params }) => Ripple.load(engine.store, engine.agents, params.id).data);
  r('GET','/api/ripples/:id/trace',({engine,params,query}) => readRippleTrace(engine.store.dir,params.id,query.has('event') ? Number(query.get('event')) : undefined,query.get('scene') ?? undefined));
  const rip = (engine: Engine, id?: string) => {
    const x = id ? Ripple.load(engine.store, engine.agents, id) : Ripple.current(engine.store, engine.agents);
    if (!x) throw new HttpError(404, 'no ripple in progress');
    return x;
  };
  r('POST', '/api/ripple/propose', ({ engine, body, server }) => server.job('propose', async (progress) => (await rip(engine).propose(body.scene, progress), rip(engine).data)));
  r('POST', '/api/ripple/accept', ({ engine, body }) => (rip(engine).accept(body.scene, body.card), rip(engine).data));
  r('POST', '/api/ripple/reject', ({ engine, body }) => (rip(engine).reject(body.scene,String(body.note ?? '').slice(0,2000)), rip(engine).data));
  r('POST','/api/ripple/defer',({engine,body}) => (rip(engine).defer(body.scene,String(body.note ?? '')),rip(engine).data));
  r('POST', '/api/ripple/reopen', ({ engine, body }) => (rip(engine).reopen(body.scene), rip(engine).data));
  r('POST', '/api/ripple/propose-prose', ({ engine, body, server }) => server.job('propose-prose', async (progress) => (await rip(engine).proposeProse(body.scene, progress), rip(engine).data)));
  r('POST', '/api/ripple/accept-prose', ({ engine, body }) => (rip(engine).acceptProse(body.scene, body.body), rip(engine).data));
  r('POST', '/api/ripple/reject-prose', ({ engine, body }) => (rip(engine).rejectProse(body.scene), rip(engine).data));
  r('POST', '/api/ripple/resolve', async ({ engine, body }) => {
    const x = rip(engine);
    await x.resolveConflict(body.scene, body.resolution,String(body.note ?? '').slice(0,2000));
    return x.data;
  });
  r('POST', '/api/ripple/expand', ({ engine, body }) => (rip(engine).expand(body.scene), rip(engine).data));
  r('POST', '/api/ripple/apply', ({ engine, server }) => server.job('apply', async (progress) => {
    const x = rip(engine);
    await x.apply(progress);
    return x.data;
  }));
  r('POST', '/api/ripple/revert', ({ engine, body, server }) => server.job('revert', async () => {
    const x = rip(engine, body.id);
    await x.revert();
    return x.data;
  }));
  r('POST', '/api/ripple/abandon', ({ engine }) => (rip(engine).abandon(), { ok: true }));
}
