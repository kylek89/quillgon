import { decideEdit, editSource, inspectEdit, listEdits, proposeEdit } from '@quillgon/core';
import type { RegisterRoute } from './routes.js';

export function registerEditRoutes(route: RegisterRoute) {
  route('GET', '/api/edits', ({ engine }) => listEdits(engine.store));
  route('GET', '/api/edits/source/:scene', ({ engine, params }) => editSource(engine.store,params.scene));
  route('GET', '/api/edits/:id', ({ engine, params }) => inspectEdit(engine.store,params.id));
  route('POST', '/api/edits', ({ engine, body }) => proposeEdit(engine.store,{ ...body, origin: 'author', receipts: {} }));
  route('POST', '/api/edits/:id/groups/:group', ({ engine, params, body }) => decideEdit(engine.store,params.id,params.group,body));
}
