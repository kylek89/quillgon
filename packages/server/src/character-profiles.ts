import { characterProfile, saveCharacterProfile } from '@quillgon/core';
import type { Handler } from './index.js';

export function registerCharacterProfileRoutes(route: (method: string, path: string, handler: Handler) => void) {
  route('GET', '/api/characters/:id/profile', ({ engine, params, query }) =>
    characterProfile(engine.store.project, params.id, query.get('scene') ?? undefined));
  route('PUT', '/api/characters/:id/profile', ({ engine, params, body, query }) =>
    saveCharacterProfile(engine.store, params.id, query.get('scene') ?? undefined, body));
}
