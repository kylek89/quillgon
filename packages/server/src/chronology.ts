import { saveStoryEvent, setSceneTime, storyLedger } from '@quillgon/core';
import type { RegisterRoute } from './routes.js';

export function registerChronologyRoutes(route: RegisterRoute) {
  route('GET', '/api/chronology', ({ engine, query }) =>
    storyLedger(engine.store.project, query.get('scene') || undefined, query.get('person') || undefined));
  route('PUT', '/api/chronology/scenes/:id', ({ engine, params, body }) => setSceneTime(engine.store, params.id, body));
  route('POST', '/api/chronology/events', ({ engine, body }) => saveStoryEvent(engine.store, body));
}
