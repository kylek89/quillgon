import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { approvedEdition, draftRevision, hashValue, sceneIdentity, type GraphStore } from '@quillgon/core';
import { Binary, type RegisterRoute } from './routes.js';

function view(store: GraphStore, id: string) {
  const scene = store.scene(id), identity = sceneIdentity(store.dir, id);
  return { id, title: scene.card.title || id, identity, approved: approvedEdition(store.dir).accepted[id] ?? null,
    hasText: !!scene.prose?.body.trim(), duplicate: scene.card.id !== id || (identity !== null && identity.folder !== id),
    basis: hashValue([id, scene.card, scene.prose?.body, identity, store.places().get(id)]) };
}
export function registerVersionRoutes(route: RegisterRoute) {
  route('GET', '/api/versions', ({ engine }) => {
    const places = engine.store.places();
    return [...engine.store.project.scenes.values()].map(s => ({ id: s.id, title: s.card.title || s.id, placed: places.has(s.id), duplicate: s.card.id !== s.id }));
  });
  route('GET', '/api/versions/scenes/:id', ({ engine, params }) => view(engine.store, params.id));
  route('GET', '/api/versions/files/:file/:revision', ({ engine, params }) => draftRevision(engine.store.dir, params.file, params.revision));
  route('GET', '/api/versions/scenes/:id/original', ({ engine, params }) => {
    const state = view(engine.store, params.id);
    if (!state.identity?.sourceHash) throw new Error('This scene has no imported original.');
    const bytes = fs.readFileSync(path.join(engine.store.dir, 'sources', 'objects', state.identity.sourceHash));
    if (createHash('sha256').update(bytes).digest('hex') !== state.identity.sourceHash) throw new Error('This source failed its integrity check.');
    return new Binary('application/octet-stream', bytes);
  });
  route('POST', '/api/versions/scenes/:id', async ({ engine, params, body, server }) => {
    server.assertIdle('change scene versions');
    const { action, basis } = z.object({ action: z.enum(['track','copy','import']), basis: z.string() }).parse(body);
    if (view(engine.store, params.id).basis !== basis) throw new Error('The scene changed. Reopen the version list before saving.');
    const mark = engine.store.writeMark();
    let id = params.id;
    if (action === 'copy') id = engine.store.copyScene(id, z.string().min(1).max(300).parse(body.title), body.place === true);
    else if (action === 'import') engine.store.importScene(id, z.string().min(1).max(300).parse(body.filename), Buffer.from(z.string().max(12_000_000).parse(body.data), 'base64'));
    else engine.store.ensureSceneVersion(id);
    await engine.store.commit('Scene versions: ' + action + ' ' + id, { files: engine.store.writtenSince(mark) });
    return view(engine.store, id);
  });
}
