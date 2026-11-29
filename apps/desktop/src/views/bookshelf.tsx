import { useState } from 'react';
import type { LibraryCard, LibraryShelf } from '@quillgon/core';
import { Ellipsis } from 'lucide-react';
import { Button } from '../components/ui';
import { libraryCoverUrl } from '../lib/api';

const kinds: Record<string, string> = { novel: 'Novel', memoir: 'Memoir', guide: 'Guide', 'life-story': 'Life story' };

function Cover({ book }: { book: LibraryCard }) {
  const [failed, setFailed] = useState(false);
  const cloth = parseInt(book.id.slice(0, 8), 16) % 4;
  return <span aria-hidden="true" className={'shelf-cover cloth-' + cloth}>
    {book.cover && !failed
      ? <img alt="" loading="lazy" decoding="async" src={libraryCoverUrl(book.id, book.cover)} onError={() => setFailed(true)} />
      : <span className="shelf-cover-title">{book.title}</span>}
  </span>;
}

function BookRow({ book, current, open, manage, busy }: {
  book: LibraryCard; current?: string; open: (id: string) => void; manage: (id: string) => void; busy: boolean;
}) {
  const available = !book.missing && !book.trashed;
  return <article className="shelf-row" aria-label={book.title}>
    <button className="shelf-open" type="button" disabled={busy} aria-describedby={`shelf-premise-${book.id}`} aria-label={(available ? 'Open ' : 'Manage ') + book.title}
      onClick={() => (available ? open : manage)(book.id)}>
      <Cover key={book.cover ?? 'cloth'} book={book} />
      <span className="shelf-copy">
        <span className="shelf-title">{book.title}</span>
        <span className="shelf-meta">{book.series ? 'Volume ' + (book.position + 1) : kinds[book.kind] ?? book.kind}
          {book.missing ? ' · Folder missing' : current === book.id ? ' · Currently open' : ''}</span>
        <span id={`shelf-premise-${book.id}`} className="shelf-premise">{book.premise || (book.missing ? 'Reconnect the folder to see its premise.' : 'No premise yet.')}</span>
      </span>
    </button>
    {available && <Button className="shelf-manage" variant="ghost" size="sm" iconOnly icon={<Ellipsis aria-hidden="true" size={17} />}
      tip={'Manage ' + book.title} aria-haspopup="dialog" disabled={busy} onClick={() => manage(book.id)} />}
  </article>;
}

export function Bookshelf({ data, books, seriesId, current, open, manage, busy }: {
  data: LibraryShelf; books: LibraryCard[]; seriesId?: string; current?: string; open: (id: string) => void; manage: (id: string) => void; busy: boolean;
}) {
  const groups = new Map<string | null, LibraryCard[]>();
  for (const book of books) {
    const group = groups.get(book.series);
    if (group) group.push(book); else groups.set(book.series, [book]);
  }
  const ordered = [...data.series].sort((a, b) => Number(b.id === seriesId) - Number(a.id === seriesId));
  const sections = ordered.filter(s => groups.has(s.id) || s.id === seriesId).map(s => ({
    id: s.id, title: s.title, archived: !!s.archived, books: (groups.get(s.id) ?? []).sort((a,b) => a.position - b.position),
  }));
  if (groups.has(null)) sections.push({ id: 'standalone', title: 'Standalone books', archived: false, books: groups.get(null)! });
  return <div className="bookshelf">{sections.map(s => <section className="shelf-group" key={s.id} aria-labelledby={'shelf-' + s.id}>
    <div className="shelf-heading"><h2 id={'shelf-' + s.id}>{s.title}</h2>
      <span>{s.archived && 'Archived · '}{s.books.length} {s.books.length === 1 ? 'book' : 'books'}</span></div>
    {s.books.length ? <div className="shelf-list">{s.books.map(book =>
      <BookRow key={book.id} book={book} current={current} open={open} manage={manage} busy={busy} />)}</div> : <p>No books in this series.</p>}
  </section>)}</div>;
}
