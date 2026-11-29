import { approvalCandidate, approvedEdition, readApprovedRevision } from '@quillgon/core';
import type { Handler } from './index.js';

export function registerEditionRoutes(route: (method: string, path: string, handler: Handler) => void) {
  route('GET', '/api/edition', ({ engine }) => approvedEdition(engine.store.dir));
  route('GET', '/api/edition/revisions/:hash', ({ engine, params }) => readApprovedRevision(engine.store.dir, params.hash));
  route('GET', '/api/edition/scenes/:id/candidate', ({ engine, params }) => approvalCandidate(engine.store.project, params.id));
  route('POST', '/api/edition/scenes/:id/approve', async ({ engine, params, body }) => {
    const { revision } = approvalCandidate(engine.store.project, params.id);
    if (revision !== body.revision) throw new Error('The scene or its placement changed. Review the current passage before approving.');
    engine.store.setSceneStatus(params.id, { status: 'approved' });
    await engine.store.commit('Approve passage ' + params.id, { files: [
      'edition/approved.json', 'edition/revisions/' + revision + '.json', 'scenes/' + params.id + '/card.yaml', 'scenes/' + params.id + '/prose.md',
    ] });
    return { revision };
  });
}
