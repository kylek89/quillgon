import fs from 'node:fs';
import path from 'node:path';
import { artworkCatalog, Book, IdeaBoard, Intent, fromYaml, parseFrontmatter, paths, Proposals,
  type BookLibrary, type InterviewState, type LibraryShelf } from '@quillgon/core';
import { listCovers } from './covers.js';
import { savedPublication } from './publication.js';

const ideaFields = IdeaBoard.pick({ logline: true, seed: true });
const bookFields = Book.pick({ title: true, guide: true, kind: true });
const premiseField = Intent.pick({ premise: true });
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

// An unfinished or damaged metadata file should only affect that part of its card.
function optional<T>(read: () => T): T | undefined {
  try { return read(); } catch { return undefined; }
}
function firstSentence(text: string) {
  const paragraph = text.trim().split(/\r?\n\s*\r?\n/, 1)[0].replace(/\s+/g, ' ');
  return sentences.segment(paragraph).containing(0)?.segment.trim() ?? '';
}

function shelfCover(dir: string) {
  const art = artworkCatalog(dir), covers = listCovers(dir, art);
  const selected = optional(() => savedPublication(dir)?.cover) ?? art.selections['cover/book/book'];
  return covers.find(c => c.id === selected)?.id ?? covers[0]?.id ?? null;
}

export function libraryShelf(library: BookLibrary): LibraryShelf {
  const view = library.view();
  const books = view.books.map(book => {
    if (book.missing) return { ...book, premise: '', cover: null };
    const read = (file: string) => fs.readFileSync(path.join(book.dir, file), 'utf8');
    const metadata = optional(() => bookFields.parse(fromYaml(read(paths.book))));
    const idea = optional(() => ideaFields.parse(fromYaml(read(paths.idea))));
    const premise = idea?.logline.trim().replace(/\s+/g, ' ') || firstSentence(
      optional(() => premiseField.parse(parseFrontmatter(read(paths.intent)).data).premise.trim())
      || optional(() => new Proposals(book.dir).get<InterviewState>('interview')?.premise.trim())
      || (metadata?.kind === 'guide' && metadata.guide.promise.trim()) || idea?.seed || '');
    return { ...book, title: metadata?.title ?? book.title, kind: metadata?.kind ?? book.kind, premise,
      cover: optional(() => shelfCover(book.dir)) ?? null };
  });
  return { ...view, books };
}
