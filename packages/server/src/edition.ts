import { approvalCandidate, approvedEdition, boundedCitation, readApprovedRevision, readAtPosition, readerEvidence, readingIndex } from '@quillgon/core';
import { Binary, type RegisterRoute } from './routes.js';
import { acceptExploration, explorationSource, saveExploration, sceneApproval, setStoryStart } from '@quillgon/core';
import { passageNotes,writePassageNote,updatePassageNote } from '@quillgon/core';
import { exportApproved, publicationForm, PublicationFormat, publicationTypes, savePublicationSettings } from './publication.js';

export function registerEditionRoutes(route: RegisterRoute) {
  route('GET','/api/edition/scenes/:id/notes',({ engine,params }) => passageNotes(engine.store,params.id));
  route('POST','/api/edition/scenes/:id/notes',({ engine,params,body }) => writePassageNote(engine.store,params.id,body));
  route('PUT','/api/edition/scenes/:id/notes/:note',({ engine,params,body }) => updatePassageNote(engine.store,params.id,params.note,body));
  route('GET','/api/edition/scenes/:id/review',({ engine,params }) => sceneApproval(engine.store,params.id));
  route('PUT','/api/edition/scenes/:id/start',({ engine,params,body }) => setStoryStart(engine.store,params.id,body));
  route('POST','/api/edition/scenes/:id/explore',({ engine,params,body }) => saveExploration(engine.store,params.id,body));
  route('POST','/api/edition/scenes/:id/explore/:draft',({ engine,params,body }) => acceptExploration(engine.store,params.id,params.draft,body.revision));
  route('GET','/api/edition/scenes/:id/explore/:draft',({ engine,params }) => explorationSource(engine.store,params.id,params.draft));
  route('GET', '/api/edition', ({ engine }) => approvedEdition(engine.store.dir));
  route('GET', '/api/reading', ({ engine, query }) => readingIndex(engine.store.dir, query.get('edition') || undefined));
  route('GET', '/api/reading/scenes/:id', ({ engine, params, query }) =>
    readAtPosition(engine.store.dir, query.get('edition') ?? '', params.id, query.has('words') ? Number(query.get('words')) : undefined));
  route('POST', '/api/reading/question', ({ engine, body }) => {
    const citations = readerEvidence(engine.store.dir, body.position, body.question, typeof body.followup === 'string' ? body.followup : '');
    return { citations };
  });
  route('POST', '/api/reading/citation', ({ engine, body }) => boundedCitation(engine.store.dir, body.position, body.citation));
  route('GET', '/api/publication', ({ engine }) => publicationForm(engine.store));
  route('PUT', '/api/publication', ({ engine, body }) => savePublicationSettings(engine.store, body));
  route('GET', '/api/publication/download/:format', async ({ engine, params, query }) => {
    const format = PublicationFormat.parse(params.format);
    const result = await exportApproved(engine.store, format, query.get('edition') || undefined);
    return new Binary(publicationTypes[format], result.bytes);
  });
  route('GET', '/api/edition/revisions/:hash', ({ engine, params }) => readApprovedRevision(engine.store.dir, params.hash));
  route('GET', '/api/edition/scenes/:id/candidate', ({ engine, params }) => approvalCandidate(engine.store.project, params.id));
  route('POST', '/api/edition/scenes/:id/approve', async ({ engine, params, body }) => {
    const { revision } = approvalCandidate(engine.store.project, params.id);
    if (revision !== body.revision) throw new Error('The scene or its placement changed. Review the current passage before approving.');
    engine.store.setSceneStatus(params.id, { status: 'approved' });
    await engine.store.commit('Approve passage ' + params.id, { files: [
      'edition/approved.json', 'edition/editions', 'edition/revisions/' + revision + '.json', 'scenes/' + params.id + '/card.yaml', 'scenes/' + params.id + '/prose.md',
    ] });
    return { revision };
  });
}
