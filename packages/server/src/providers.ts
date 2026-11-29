import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import { hashValue, paths, ProviderProfiles, TaskRoute, type GraphStore } from '@quillgon/core';
import { codexEnv, routingTasks } from '@quillgon/agents';
import { HttpError, type RegisterRoute } from './routes.js';

function device<T>(work: (profiles: ProviderProfiles) => T) {
  const profiles = new ProviderProfiles();
  try { return work(profiles); } finally { profiles.close(); }
}
function routes(store: GraphStore) {
  const assigned = store.book.provider_routes ?? {};
  return { assigned, basis: hashValue(assigned), tasks: ['default', ...routingTasks] };
}
export async function probeProfile(id: string) {
  const p = device(profiles => profiles.resolve(id));
  let outcome: string, models: string[] = [];
  if (p.provider === 'codex') {
    const result = spawnSync(process.env.QUILLGON_CODEX_PATH || 'codex', ['login', 'status'], {
      env: codexEnv(), encoding: 'utf8', timeout: 10000, windowsHide: true,
    });
    outcome = result.status === 0 ? 'Codex sign-in available' : 'Codex sign-in unavailable';
    if (result.status === 0 && p.model) models = [p.model];
  } else {
    const headers: Record<string, string> = {};
    if (p.provider === 'anthropic') { headers['anthropic-version'] = '2023-06-01'; headers['x-api-key'] = p.key; }
    else if (p.key) headers.authorization = 'Bearer ' + p.key;
    try {
      const end = p.provider === 'anthropic' && !p.endpoint.endsWith('/v1') ? '/v1/models' : '/models';
      const response = await fetch(p.endpoint + end, { headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!response.ok) outcome = 'Connection returned HTTP ' + response.status;
      else {
        const data = z.object({ data: z.array(z.object({ id: z.string().max(250) })) }).parse(await response.json());
        models = data.data.map(m => m.id).slice(0, 500); outcome = 'Connected';
      }
    } catch { outcome = 'Could not read the model list'; }
  }
  return device(profiles => { profiles.recordProbe(p, outcome, models); return profiles.probes(p.id); });
}
export function registerProviderRoutes(route: RegisterRoute) {
  route('GET', '/api/providers', ({ engine }) => device(profiles => ({ profiles: profiles.list(), vault: profiles.state(), ...routes(engine.store) })));
  route('POST', '/api/providers/vault', ({ body }) => device(profiles => {
    if (body.action === 'lock') { profiles.lock(); return profiles.state(); }
    if (body.action === 'unlock') return profiles.unlock(body.passphrase);
    throw new HttpError(400, 'Choose an available vault action.');
  }));
  route('POST', '/api/providers', ({ body }) => device(profiles => profiles.save(body)));
  route('GET', '/api/providers/:id/probes', ({ params }) => device(profiles => profiles.probes(params.id)));
  route('POST', '/api/providers/:id/probes', ({ params }) => probeProfile(params.id));
  route('PUT', '/api/providers/routes', async ({ engine, body }) => {
    const { task, basis, value } = z.object({ task: z.enum(['default', ...routingTasks]), basis: z.string(), value: TaskRoute.nullable() }).parse(body);
    const current = routes(engine.store);
    if (current.basis !== basis) throw new HttpError(409, 'Task routes changed. Reload before saving.');
    const ids = new Set(device(profiles => profiles.list().map(p => p.id)));
    if (value && (!ids.has(value.primary) || (value.fallback && !ids.has(value.fallback)))) throw new Error('Choose a connection on this device.');
    const next = { ...current.assigned };
    if (value) next[task] = value; else delete next[task];
    engine.store.updateBook({ provider_routes: next });
    await engine.store.commit('Set provider route for ' + task, { files: [paths.book] });
    return routes(engine.store);
  });
}
