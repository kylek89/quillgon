import { addStoryClaim, claimView, readingIndex, saveStoryEvent, setSceneTime, storyLedger } from '@quillgon/core';
import { z } from 'zod';
import type { RegisterRoute } from './routes.js';

export function registerChronologyRoutes(route: RegisterRoute) {
  route('GET', '/api/chronology', ({ engine, query }) =>
    storyLedger(engine.store.project, query.get('scene') || undefined, query.get('person') || undefined));
  route('PUT', '/api/chronology/scenes/:id', ({ engine, params, body }) => setSceneTime(engine.store, params.id, body));
  route('POST', '/api/chronology/events', ({ engine, body }) => saveStoryEvent(engine.store, body));
  route('GET', '/api/claims', ({ engine, query }) => {
    const side = z.enum(['entering', 'leaving']).parse(query.get('side') || 'leaving');
    const perspective = z.enum(['author', 'character', 'reader']).parse(query.get('perspective') || 'author');
    return claimView(engine.store.project, query.get('scene'), side, perspective, query.get('person') || undefined);
  });
  route('GET', '/api/claims/sources', ({ engine }) => readingIndex(engine.store.dir).chapters.flatMap(ch => ch.scenes));
  route('POST', '/api/claims', ({ engine, body }) => addStoryClaim(engine.store, body));
}
