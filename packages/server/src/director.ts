import { chatPins, directBook, directorDraft, directorTurns, planningChoices, recordPlanningChoice, saveDirectorDraft, validateDirectorRequest } from '@quillgon/core';
import { z } from 'zod';
import type { RegisterRoute } from './routes.js';
import { decideDiscovery,discoveryDecision,worldCatalog } from '@quillgon/core';

export function registerDirectorRoutes(route: RegisterRoute) {
  route('GET','/api/director',({ engine }) => {
    const s = engine.store, p = s.project;
    const turns = directorTurns(s.dir);
    return { ...directorDraft(s),turns,pins: chatPins(s,'book-director'),choices: planningChoices(s.dir),
      decisions: Object.fromEntries(turns.flatMap(t => (t.discoveries ?? []).map((_,i) => [t.request.id + '/' + i,discoveryDecision(s,t.request.id,i)]))),
      topics: [{ kind: 'planning',key: 'intent',title: 'Book intent' },{ kind: 'planning',key: 'board',title: 'Idea board' },{ kind: 'planning',key: 'outline',title: 'Manuscript outline' },
        ...[...p.characters.values()].map(c => ({ kind: 'character',key: c.id,title: c.bio.name })),
        ...[...p.scenes.values()].map(s => ({ kind: 'card',key: s.id,title: s.card.title })),
        ...p.factGlossary.facts.map(f => ({ kind: 'fact',key: f.id,title: f.statement })),
        ...p.timeline.events.map(e => ({ kind: 'event',key: e.id,title: e.description })),
        ...p.research.sources.map(e => ({ kind: 'material',key: e.id,title: e.title })),
        ...worldCatalog(s.dir).entries.map(e => ({ kind: 'world',key: e.id,title: e.title })),
        ...s.listReports().filter(f => /^[\w.-]+\.(?:md|json|txt|yaml)$/.test(f)).map(f => ({ kind: 'report',key: f,title: f }))] };
  });
  route('PUT','/api/director/draft',({ engine,body }) => {
    if (body.book !== engine.store.book.book_id) throw new Error('The active book changed. The prior composer remains on this device.');
    return saveDirectorDraft(engine.store,body);
  });
  route('POST','/api/director/turns',({ engine,body,server }) => {
    if (body.book !== undefined && body.book !== engine.store.book.book_id) throw new Error('The active book changed. Reopen the Director for this book.');
    const request = validateDirectorRequest(engine.store,body);
    return server.job('Director Chat',(progress,journal,run) => {
      progress('Reading selected sources');
      return directBook(engine,request,{ run: run.id,current: () => {
        const c = journal.calls(run.id,run.calls)[0];
        return { call: run.calls,model: String(c?.model ?? 'unknown'),cost: c?.provider === 'offline' ? 0 : typeof c?.cost === 'number' ? c.cost : null };
      } });
    });
  });
  route('POST','/api/director/turns/:id/choice/:reply',({ engine,params,body }) => {
    const turn = directorTurns(engine.store.dir).find(t => t.request.id === params.id);
    const reply = z.coerce.number().int().nonnegative().parse(params.reply), comparison = turn?.replies[reply];
    if (!comparison?.options.length) throw new Error('Open a saved comparison before choosing an option.');
    return recordPlanningChoice(engine.store,params.id,reply,comparison.options,body);
  });
  route('POST','/api/director/turns/:id/discoveries/:index',({ engine,params,body }) => {
    const turn = directorTurns(engine.store.dir).find(t => t.request.id === params.id);
    const index = z.coerce.number().int().nonnegative().parse(params.index), entry = turn?.discoveries?.[index];
    if (!entry || !turn) throw new Error('Open a saved discovery to review it.');
    return decideDiscovery(engine.store,turn.request.id,index,entry,body);
  });
}
