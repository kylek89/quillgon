import path from 'node:path';
import { BookLibrary,findInBook,SearchGroup,seriesWorkspace,seriesSource,seriesPassage,editSeriesCanon,seriesRipples } from '@quillgon/core';
import { HttpError, type Handler, type RegisterRoute } from './routes.js';
import { libraryShelf } from './bookshelf.js';
import { coverImage } from './covers.js';

export function withLibrary<T>(home: string, work: (library: BookLibrary) => T): T {
  const library = new BookLibrary(home);
  try { return work(library); } finally { library.close(); }
}

export function registerLibraryRoutes(route: RegisterRoute, home: () => string, expand: (p: string) => string) {
  route('GET','/api/find',({ engine,query }) => findInBook(engine.store,query.get('q') ?? '',SearchGroup.parse(query.get('group') || 'all'),withLibrary(home(),lib => lib.view().series)));
  const handle = (method: string, url: string, fn: (library: BookLibrary, ctx: Parameters<Handler>[0]) => unknown) =>
    route(method, '/api/library' + url, ctx => withLibrary(home(), library => fn(library, ctx)), true);
  handle('GET', '', library => libraryShelf(library));
  handle('GET', '/:book/covers/:id/image', (library, { params }) => {
    const book = library.book(params.book);
    try { return coverImage(book.dir, params.id); }
    catch { throw new HttpError(404, 'Book cover unavailable.'); }
  });
  handle('GET','/series/canon/:id',(library,{params}) => seriesWorkspace(library,params.id));
  handle('PUT','/series/canon/:id',(library,{params,body}) => editSeriesCanon(library,params.id,body));
  handle('GET','/series/canon/:id/ripples',(library,{params}) => seriesRipples(library,params.id));
  handle('GET','/series/canon/:id/source/:volume',(library,{params,query}) => seriesSource(library,params.id,params.volume,query.get('edition') ?? undefined));
  handle('GET','/series/canon/:id/source/:volume/:scene',(library,{params,query}) => seriesPassage(library,params.id,params.volume,query.get('edition') ?? '',params.scene));
  handle('POST', '/open', (library, { body, server }) => {
    server.assertIdle('open another book');
    server.open(library.book(body.id).dir);
  });
  handle('POST', '/relocate', (library, { body }) => library.relocate(body.id, path.resolve(expand(body.dir))));
  handle('POST', '/move', (library, { body }) => {
    if (body.direction !== -1 && body.direction !== 1) throw new Error('Choose a shelf direction.');
    library.move(body.id, body.direction, body.scope === 'standalone');
  });
  handle('POST', '/trash', (library, { body, server }) => {
    if (typeof body.trashed !== 'boolean') throw new Error('Choose trash or restore.');
    const current = body.trashed && server.engine?.store.book.book_id === body.id;
    if (current) server.assertIdle('trash the open book');
    library.trash(body.id, body.trashed);
    if (current) server.unloadBook();
  });
  route('POST', '/api/library/fork', async ({ body, server }) => {
    server.assertIdle('fork a book');
    const library = new BookLibrary(home());
    try { return { id: await library.fork(body.id, body.title) }; } finally { library.close(); }
  }, true);
  handle('POST', '/series', (library, { body }) => ({ id: library.createSeries(body.title) }));
  handle('POST', '/series/archive', (library, { body }) => {
    if (typeof body.archived !== 'boolean') throw new Error('Choose archive or restore.');
    library.archiveSeries(body.id, body.archived);
  });
  handle('POST', '/series/preview', (library, { body }) => library.preview(body.book, body.series, body.position));
  handle('POST', '/series/apply', (library, { body }) => library.apply(body));
}
