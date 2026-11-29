import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { GraphStore } from './store.js';
import { fromYaml, hashValue } from './util.js';
import { Book } from './schemas/index.js';
import { saveSeriesPosition } from './series-canon.js';
import { ArchiveConflict, resumeArchives, type PortableManifest } from './portable.js';

interface ShelfBook {
  id: string; dir: string; title: string; kind: string; shelf: number; trashed: number;
  series: string | null; position: number; opened: string;
}
interface Series { id: string; title: string; archived: number }
interface LibraryEvent { at: string; action: string; subject: string }
export interface SeriesChange {
  book: string; series: string | null; position: number;
  volumes: { id: string; title: string; before: string[]; after: string[] }[];
  basis: string;
}
const uuid = z.uuid();
const titleText = z.string().trim().min(1).max(300);
const exists = (dir: string) => fs.existsSync(path.join(dir, 'book.yaml'));

export class BookLibrary {
  private db: Database.Database;
  constructor(readonly home: string) {
    const dir = path.join(home, '.quillgon');
    fs.mkdirSync(dir, { recursive: true });
    this.db = new Database(path.join(dir, 'library.sqlite'));
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS series (id TEXT PRIMARY KEY, title TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY, dir TEXT NOT NULL UNIQUE, title TEXT NOT NULL, kind TEXT NOT NULL,
        shelf INTEGER NOT NULL, opened TEXT NOT NULL, trashed INTEGER NOT NULL DEFAULT 0,
        series TEXT REFERENCES series(id), position INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL);
    `);
    if (fs.existsSync(path.join(home, 'Books', 'Restored'))) resumeArchives(this);
  }

  close() { this.db.close(); }
  private syncPositions(only?: string) {
    const books = this.books();
    for (const b of books) if ((!only || b.id === only) && exists(b.dir)) {
      const earlier = b.series && !b.trashed ? books.filter(a => a.series === b.series && !a.trashed && a.position < b.position).sort((a,c) => a.position-c.position).map(a => a.id) : [];
      saveSeriesPosition(b.dir,b.id,b.trashed ? null : b.series,earlier);
    }
  }
  private event(action: string, subject: string) {
    this.db.prepare('INSERT INTO events(at, action, subject) VALUES (?, ?, ?)').run(new Date().toISOString(), action, subject);
  }
  private books(): ShelfBook[] {
    return this.db.prepare('SELECT * FROM books ORDER BY shelf, id').all() as ShelfBook[];
  }
  book(id: string) {
    const book = this.db.prepare('SELECT * FROM books WHERE id = ?').get(uuid.parse(id)) as ShelfBook | undefined;
    if (!book) throw new Error('Unknown library book.');
    return book;
  }
  private series(): Series[] { return this.db.prepare('SELECT * FROM series ORDER BY title, id').all() as Series[]; }
  historyFor(ids: string[]) {
    const subjects = new Set(ids);
    return (this.db.prepare('SELECT at, action, subject FROM events ORDER BY seq').all() as LibraryEvent[]).filter(e => subjects.has(e.subject));
  }
  checkRestore(manifest: PortableManifest) {
    const existing = new Set(this.books().map(b => b.id));
    if (manifest.books.some(b => existing.has(b.id))) throw new ArchiveConflict('This library already has a book from this archive. Use file recovery to repair its saved revisions.');
    if (this.series().some(s => s.id === manifest.series?.id)) throw new ArchiveConflict('This series already exists in the library.');
  }
  attachRestore(folder: string, manifest: PortableManifest) {
    this.db.transaction(() => {
      const existing = new Map(this.books().map(b => [b.id, b.dir]));
      if (manifest.books.every(b => existing.get(b.id) === fs.realpathSync(path.join(folder, b.id)))) return;
      this.checkRestore(manifest);
      const series = manifest.series;
      if (series) this.db.prepare('INSERT INTO series(id, title, archived) VALUES (?, ?, ?)').run(series.id, series.title, Number(series.archived));
      for (const [position, book] of manifest.books.entries()) {
        const store = GraphStore.open(path.join(folder, book.id), { noIndex: true });
        try {
          if (store.book.book_id !== book.id) throw new Error('Restored book identity changed.');
          this.register(store);
        } finally { store.close(); }
        if (series) this.db.prepare('UPDATE books SET series = ?, position = ? WHERE id = ?').run(series.id, position, book.id);
      }
      const record = this.db.prepare('INSERT INTO events(at, action, subject) VALUES (?, ?, ?)');
      const subjects = new Set(manifest.books.map(b => b.id));
      if (series) subjects.add(series.id);
      for (const e of manifest.history) if (subjects.has(e.subject)) record.run(e.at, e.action, e.subject);
      this.event('Restored archive', series?.id ?? manifest.books[0].id);
    }).immediate();
    this.syncPositions();
  }
  view() {
    return {
      books: this.books().map(b => ({ ...b, missing: !exists(b.dir) })),
      series: this.series(),
      history: this.db.prepare('SELECT at, action, subject FROM events ORDER BY seq DESC LIMIT 100').all() as LibraryEvent[],
    };
  }

  register(store: GraphStore) {
    const dir = fs.realpathSync(store.dir);
    if (!exists(dir)) throw new Error('Choose a book folder containing book.yaml.');
    Book.parse(fromYaml(fs.readFileSync(path.join(dir, 'book.yaml'), 'utf8')));
    if (!store.book.book_id) {
      const registered = this.db.prepare('SELECT id FROM books WHERE dir = ?').get(dir) as { id: string } | undefined;
      store.updateBook({ book_id: registered?.id ?? randomUUID() });
    }
    const id = store.book.book_id!;
    this.db.transaction(() => {
      const old = this.db.prepare('SELECT * FROM books WHERE id = ?').get(id) as ShelfBook | undefined;
      if (old?.trashed) throw new Error('Restore this book from the library Trash to reopen it.');
      if (old && old.dir !== dir && exists(old.dir)) throw new Error('This book ID already has a folder. Use Fork book to create an independent copy.');
      const at = new Date().toISOString();
      if (old) {
        this.db.prepare('UPDATE books SET dir = ?, title = ?, kind = ?, opened = ? WHERE id = ?').run(dir, store.book.title, store.book.kind, at, id);
        if (old.dir !== dir) this.event('Relocated book', id);
      } else {
        this.db.prepare('INSERT INTO books(id, dir, title, kind, shelf, opened) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(shelf), 0) + 1 FROM books), ?)').run(id, dir, store.book.title, store.book.kind, at);
        this.event('Registered book', id);
      }
    }).immediate();
    this.syncPositions(id);
    return id;
  }

  visibleRecents<T extends { dir: string }>(recent: T[]) {
    const registered = this.db.prepare('SELECT trashed FROM books WHERE dir = ?');
    return recent.filter(entry => {
      if (!exists(entry.dir)) return false;
      const book = registered.get(fs.realpathSync(entry.dir)) as { trashed: number } | undefined;
      return !book?.trashed;
    });
  }

  relocate(id: string, folder: string) {
    const dir = fs.realpathSync(folder);
    if (!exists(dir) || Book.parse(fromYaml(fs.readFileSync(path.join(dir, 'book.yaml'), 'utf8'))).book_id !== id) {
      throw new Error('The selected folder belongs to a different book.');
    }
    this.db.transaction(() => {
      const old = this.book(id);
      if (old.dir === dir) return;
      if (exists(old.dir)) throw new Error('The registered book is still present at its original path.');
      this.db.prepare('UPDATE books SET dir = ? WHERE id = ?').run(dir, id);
      this.event('Relocated book', id);
    }).immediate();
  }

  trash(id: string, trashed: boolean) {
    this.db.transaction(() => {
      const book = this.book(id);
      if (!!book.trashed === trashed) return;
      this.db.prepare('UPDATE books SET trashed = ? WHERE id = ?').run(Number(trashed), id);
      this.event(trashed ? 'Moved book to Trash' : 'Restored book', id);
    }).immediate();
    this.syncPositions();
  }

  move(id: string, direction: -1 | 1, standaloneOnly = false) {
    this.db.transaction(() => {
      const active = this.books().filter(b => !b.trashed && (!standaloneOnly || !b.series));
      const index = active.findIndex(b => b.id === id);
      if (index < 0) throw new Error('Choose a book on the shelf.');
      const next = active[index + direction];
      if (!next) return;
      const update = this.db.prepare('UPDATE books SET shelf = ? WHERE id = ?');
      update.run(next.shelf, id); update.run(active[index].shelf, next.id);
      this.event('Reordered book', id);
    }).immediate();
  }

  createSeries(title: string) {
    const id = randomUUID();
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO series(id, title) VALUES (?, ?)').run(id, titleText.parse(title));
      this.event('Created series', id);
    }).immediate();
    return id;
  }

  archiveSeries(id: string, archived: boolean) {
    this.db.transaction(() => {
      if (!this.db.prepare('UPDATE series SET archived = ? WHERE id = ?').run(Number(archived), uuid.parse(id)).changes) throw new Error('Unknown series.');
      this.event(archived ? 'Archived series' : 'Restored series', id);
    }).immediate();
  }

  preview(book: string, series: string | null, position: number): SeriesChange {
    const current = this.book(book);
    const records = this.series();
    if (current.trashed) throw new Error('Restore this book before changing its membership.');
    if (series !== null && !records.some(s => s.id === series && !s.archived)) throw new Error('Choose an active series.');
    z.number().int().nonnegative().parse(position);
    const affected = new Set([current.series, series]);
    const books = this.books();
    const volumes = records.filter(s => affected.has(s.id)).map(s => {
      const before = books.filter(b => b.series === s.id).sort((a, b) => a.position - b.position).map(b => b.id);
      const after = before.filter(id => id !== book);
      if (s.id === series) after.splice(Math.min(position, after.length), 0, book);
      return { id: s.id, title: s.title, before, after };
    });
    return { book, series, position, volumes, basis: hashValue([book, current.series, series, position, volumes]) };
  }

  apply(change: Pick<SeriesChange, 'book' | 'series' | 'position' | 'basis'>) {
    this.db.transaction(() => {
      const checked = this.preview(change.book, change.series, change.position);
      if (checked.basis !== change.basis) throw new Error('Series membership changed. Preview the updated sequence.');
      this.db.prepare('UPDATE books SET series = NULL, position = 0 WHERE id = ?').run(change.book);
      const update = this.db.prepare('UPDATE books SET series = ?, position = ? WHERE id = ?');
      for (const stack of checked.volumes) stack.after.forEach((id, i) => update.run(stack.id, i, id));
      this.event('Changed series membership', change.book);
    }).immediate();
    this.syncPositions();
  }

  async fork(id: string, title: string) {
    const source = this.book(id);
    const name = titleText.parse(title);
    if (source.trashed || !exists(source.dir)) throw new Error('Choose an available book to fork.');
    const parent = path.join(this.home, 'Books', 'Forks');
    const child = randomUUID();
    fs.mkdirSync(parent, { recursive: true });
    const physicalParent = fs.realpathSync(parent);
    const destination = path.join(physicalParent, child);
    const relative = path.relative(fs.realpathSync(source.dir), destination);
    if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) throw new Error('The fork destination must be outside the source book.');
    const staging = fs.mkdtempSync(path.join(physicalParent, '.new-'));
    let installed = false;
    let store: GraphStore | null = null;
    try {
      const omit = new Set(['.git', '.engine', 'export', 'node_modules', 'audio']);
      fs.cpSync(source.dir, staging, { recursive: true, filter: file => {
        const part = path.basename(file);
        return !fs.lstatSync(file).isSymbolicLink() && !omit.has(part) && !part.startsWith('.env');
      } });
      store = GraphStore.open(staging, { noIndex: true });
      store.saveBook({ ...store.book, title: name, book_id: child, forked_from: source.id }, { newFork: true });
      await store.repo.init();
      await store.checkpoint('Fork of ' + source.title);
      store.close(); store = null;
      fs.renameSync(staging, destination);
      installed = true;
      store = GraphStore.open(destination, { noIndex: true });
      const fork = store;
      this.db.transaction(() => {
        this.register(fork);
        this.event('Forked from ' + source.id, child);
      }).immediate();
      return child;
    } catch (error) {
      store?.close(); store = null;
      if (installed && path.dirname(destination) === physicalParent) fs.renameSync(destination, staging);
      throw error;
    } finally {
      store?.close();
      if (path.dirname(staging) === physicalParent) fs.rmSync(staging, { recursive: true, force: true });
    }
  }
}
export type LibraryView = ReturnType<BookLibrary['view']>;
export type LibraryCard = LibraryView['books'][number] & { premise: string; cover: string | null };
export type LibraryShelf = Omit<LibraryView, 'books'> & { books: LibraryCard[] };
