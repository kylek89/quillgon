import { characterProfile, saveCharacterProfile } from '@quillgon/core';
import type { RegisterRoute } from './routes.js';

export function registerCharacterProfileRoutes(route: RegisterRoute) {
  route('GET', '/api/characters/:id/profile', ({ engine, params, query }) =>
    characterProfile(engine.store.project, params.id, query.get('scene') ?? undefined));
  route('PUT', '/api/characters/:id/profile', ({ engine, params, body, query }) =>
    saveCharacterProfile(engine.store, params.id, query.get('scene') ?? undefined, body));
}
