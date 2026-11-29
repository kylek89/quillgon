import { adoptEncounter, configureEncounters, designateEncounter, encounterCoverage, Id, proposeEncounter, type EncounterProposal } from '@quillgon/core';
import { encounterDraft, reviewEncounterDraft } from '@quillgon/core';
import type { Handler } from './index.js';

export function registerEncounterRoutes(route: (method: string, path: string, handler: Handler) => void) {
  route('PUT', '/api/encounters/settings', ({ engine, body }) => configureEncounters(engine, body));
  route('GET', '/api/encounters', ({ engine }) => encounterCoverage(engine.store.project));
  route('GET', '/api/encounters/scenes/:id/review', ({ engine, params }) => ({ draft: encounterDraft(engine, params.id) }));
  route('PUT', '/api/encounters/scenes/:id/review', ({ engine, params, body }) => reviewEncounterDraft(engine, params.id, body));
  route('GET', '/api/encounters/chapters/:id', ({ engine, params }) => ({
    proposal: engine.pipeline.proposals.get<EncounterProposal>('encounter-' + Id.parse(params.id)),
  }));
  route('POST', '/api/encounters/propose', ({ engine, server, body }) => server.job('encounter options', () => proposeEncounter(engine, body)));
  route('POST', '/api/encounters/adopt', ({ engine, body }) => adoptEncounter(engine, body));
  route('PUT', '/api/encounters/scenes/:id', ({ engine, params, body }) => designateEncounter(engine, params.id, body));
}
