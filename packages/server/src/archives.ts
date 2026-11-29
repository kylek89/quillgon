import { BookLibrary, checkSavedRevisions, checkSavedSources, GraphStore, listRestorePoints, pointBytes, repairRevision, restoreArchive, saveRestorePoint } from '@quillgon/core';
import { z } from 'zod';
import { Binary, type RegisterRoute } from './routes.js';
import { withLibrary } from './library.js';

const selection = z.object({ book: z.uuid().optional(), series: z.uuid().optional(), name: z.string().trim().min(1).max(200), audio: z.boolean().default(false), media: z.boolean().default(true) });
export function registerArchiveRoutes(route: RegisterRoute, home: () => string) {
  route('GET', '/api/library/backups/:id', ({ params }) => listRestorePoints(home(), z.uuid().parse(params.id)), true);
  route('POST', '/api/library/backups', ({ body, server }) => {
    server.assertIdle('create a restore point');
    const pick = selection.parse(body);
    if (!!pick.book === !!pick.series) throw new Error('Choose one book or one series.');
    return withLibrary(home(), lib => saveRestorePoint(lib, pick, pick.name, pick.audio, false, pick.media));
  }, true);
  route('GET', '/api/library/archives/:id/download', ({ params }) => new Binary('application/gzip', pointBytes(home(), params.id)), true);
  route('POST', '/api/library/archives/restore', async ({ body, server }) => {
    server.assertIdle('restore an archive');
    if (!Buffer.isBuffer(body)) throw new Error('Choose a Quillgon archive file.');
    const library = new BookLibrary(home());
    try { return { books: await restoreArchive(library, body) }; } finally { library.close(); }
  }, true);
  route('GET', '/api/library/integrity/:id', ({ params }) => withLibrary(home(), library => {
    const book = library.book(params.id);
    const store = GraphStore.open(book.dir, { noIndex: true });
    try {
      return { book: book.id, checked: new Date().toISOString(), scenes: store.project.scenes.size, characters: store.project.characters.size,
        issues: store.issues.map(i => ({ file: i.file, field: i.path, severity: i.severity })),
        damaged: [...checkSavedRevisions(book.dir),...checkSavedSources(book.dir)], backups: listRestorePoints(home(), book.id).length };
    } finally { store.close(); }
  }), true);
  route('POST', '/api/library/archives/repair', ({ body, server }) => {
    server.assertIdle('repair a saved revision');
    withLibrary(home(), lib => repairRevision(lib, body.book, body.point, body.revision,body.kind));
  }, true);
}

// Capture a new automatic point after an accepted change, at most once per day per book.
export function automaticPoint(home: string, id: string) {
  const latest = listRestorePoints(home, id).find(p => p.automatic);
  if (latest && Date.now() - Date.parse(latest.created) < 24 * 60 * 60 * 1000) return;
  withLibrary(home, lib => saveRestorePoint(lib, { book: id }, 'Automatic restore point', false, true));
}
