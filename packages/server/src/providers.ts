import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import { Book, deviceProfiles, hashValue, SharedModels, TaskRoute, type GraphStore, type PublicProfile } from '@quillgon/core';
import { codexEnv, routingTasks } from '@quillgon/agents';
import { HttpError, type RegisterRoute } from './routes.js';

function readyForNewBook(p: PublicProfile) {
  return !p.needsKey && (p.hasKey || p.provider === 'codex' || (p.provider === 'openai-compatible' && p.endpoint !== 'https://openrouter.ai/api/v1'));
}

function newBookModels(store?: GraphStore) {
  const { profiles, shared } = deviceProfiles(device => ({
    profiles: device.list().filter(readyForNewBook).map(({ id, name, model }) => ({ id, name, model })),
    shared: device.sharedModels(),
  }));
  if (shared) {
    const id = shared.provider_routes?.default?.primary;
    const profile = profiles.find(p => p.id === id);
    const tier = shared.models.frontier;
    const providerNames = { openai: 'OpenAI', codex: 'Codex subscription', 'openai-compatible': 'OpenAI-compatible', anthropic: 'Anthropic', offline: 'Offline' };
    const name = id ? profile?.name ?? 'Unavailable connection' : providerNames[tier?.provider ?? 'openai'];
    const model = id ? profile?.model : tier?.provider === 'offline' ? '' : tier?.model;
    return { profiles: [], suggested: 'shared', sharedLabel: [name, model].filter(Boolean).join(' · ') };
  }
  const current = store?.book.provider_routes?.default?.primary;
  const preferred = profiles.find(p => p.id === current) ?? (profiles.length === 1 ? profiles[0] : undefined);
  const tier = store?.book.models.frontier?.provider;
  const builtIn = tier === 'offline' || tier === 'codex' ? tier : process.env.OPENAI_API_KEY ? 'openai' : '';
  return { profiles, suggested: preferred?.id ?? (profiles.length ? '' : builtIn) };
}

export function validateNewBookConnection(id: unknown) {
  const match = deviceProfiles(profiles => profiles.list().find(p => p.id === id && readyForNewBook(p)));
  if (!match) throw new HttpError(422, 'Choose a saved connection that is available on this device.');
  return match.id;
}

export function modelConfiguration(store: GraphStore) {
  const shared = deviceProfiles(profiles => profiles.sharedModels());
  return { ...SharedModels.parse(shared ?? store.book), shared: shared !== null, basis: hashValue(shared) };
}

function routes(store: GraphStore) {
  const settings = modelConfiguration(store);
  return { assigned: settings.provider_routes ?? {}, shared: settings.shared, basis: settings.basis, tasks: ['default', ...routingTasks] };
}

export function initializeModelDefaults(book: Book, connection?: string) {
  const settings = SharedModels.parse(book);
  if (connection) settings.provider_routes = { default: { primary: connection } };
  deviceProfiles(profiles => profiles.saveSharedModels(settings, hashValue(null)));
}

function saveModels(settings: SharedModels, basis: string) {
  if (!deviceProfiles(profiles => profiles.saveSharedModels(settings, basis)))
    throw new HttpError(409, 'Shared model settings changed. Reload before saving.');
}

export async function probeProfile(id: string) {
  const p = deviceProfiles(profiles => profiles.resolve(id));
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
  return deviceProfiles(profiles => { profiles.recordProbe(p, outcome, models); return profiles.probes(p.id); });
}
export function registerProviderRoutes(route: RegisterRoute) {
  route('GET', '/api/providers/new-book', ({ server }) => newBookModels(server.engine?.store), true);
  route('GET', '/api/providers', ({ engine }) => deviceProfiles(profiles => ({ profiles: profiles.list(), ...routes(engine.store) })));
  route('POST', '/api/providers', ({ body }) => deviceProfiles(profiles => profiles.save(body)));
  route('GET', '/api/providers/:id/probes', ({ params }) => deviceProfiles(profiles => profiles.probes(params.id)));
  route('POST', '/api/providers/:id/probes', ({ params }) => probeProfile(params.id));
  route('PUT', '/api/providers/models', ({ engine, body }) => {
    const edit = SharedModels.pick({ models: true, agents: true }).extend({ basis: z.string() }).parse(body);
    saveModels({ ...modelConfiguration(engine.store), models: edit.models, agents: edit.agents }, edit.basis);
    return modelConfiguration(engine.store);
  });
  route('PUT', '/api/providers/routes', ({ engine, body }) => {
    const { task, basis, value } = z.object({ task: z.enum(['default', ...routingTasks]), basis: z.string(), value: TaskRoute.nullable() }).parse(body);
    const current = routes(engine.store);
    if (current.basis !== basis) throw new HttpError(409, 'Task routes changed. Reload before saving.');
    const ids = new Set(deviceProfiles(profiles => profiles.list().map(p => p.id)));
    if (value && (!ids.has(value.primary) || (value.fallback && !ids.has(value.fallback)))) throw new Error('Choose a connection on this device.');
    const next = { ...current.assigned };
    if (value) next[task] = value; else delete next[task];
    saveModels({ ...modelConfiguration(engine.store), provider_routes: next }, basis);
    return routes(engine.store);
  });
}
