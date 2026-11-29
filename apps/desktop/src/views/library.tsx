import { useCallback, useEffect, useState } from 'react';
import type { LibraryShelf, SeriesChange } from '@quillgon/core';
import { Plus } from 'lucide-react';
import { Bookshelf } from './bookshelf';
import { NewBookForm } from './new-book-form';
import { Button, Dialog, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { BackupPanel, RestoreArchive } from './backups';
import { SeriesCanon } from './series-canon';

export function LibraryPanel({ seriesId }: { seriesId?: string }) {
  const { refresh, go, project } = useApp();
  const [data, setData] = useState<LibraryShelf | null>(null);
  const [selected, setSelected] = useState('');
  const [trash, setTrash] = useState(false);
  const [series, setSeries] = useState('');
  const [position, setPosition] = useState(1);
  const [forkTitle, setForkTitle] = useState('');
  const [folder, setFolder] = useState('');
  const [seriesTitle, setSeriesTitle] = useState('');
  const [preview, setPreview] = useState<SeriesChange | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => { const d = await get<LibraryShelf>('/library'); setData(d); return d; }, []);
  useEffect(() => { load().catch(e => setError(String(e))); }, [load]);
  const books = data?.books.filter(b => !!b.trashed === trash) ?? [];
  const book = books.find(b => b.id === selected);
  const name = (id: string) => data?.books.find(b => b.id === id)?.title ?? id;
  const bookId = book?.id;
  const membership = book?.series ?? '';
  const slot = book?.position ?? 0;
  useEffect(() => {
    setSeries(membership); setPosition(slot + 1); setForkTitle(''); setFolder(''); setPreview(null);
  }, [bookId, membership, slot]);
  async function act(work: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function change(url: string, body: object, note: string) {
    await post('/library/' + url, body); await load(); setPreview(null); setNotice(note);
  }
  const standalone = books.filter(b => !b.series);
  const messages = <>{(busy || notice) && <p role="status">{busy ? 'Updating library…' : notice}</p>}{error && <p role="alert">{error}</p>}</>;
  function open(id: string) {
    void act(async () => { await post('/library/open', { id }); await refresh(); go('dashboard'); });
  }
  return <section className="stack lg" aria-label="Library">
    <div className="btn-row shelf-tabs"><Button aria-pressed={!trash} onClick={() => { setSelected(''); setTrash(false); }}>Bookshelf</Button>
      <Button aria-pressed={trash} onClick={() => { setSelected(''); setTrash(true); }}>Trash</Button></div>
    {!book && messages}
    {!data && !error && <p role="status">Loading books…</p>}
    {data && !books.length && <p>{trash ? 'Trash is empty.' : 'Open or create a book to add it to the shelf.'}</p>}
    {data && <Bookshelf data={data} books={books} seriesId={trash ? undefined : seriesId} current={project?.book.book_id}
      busy={busy} open={open} manage={id => { setSelected(id); setError(''); setNotice(''); }} />}
    {book && <Dialog title={'Manage ' + book.title} onClose={() => { if (!busy) setSelected(''); }}>
      <div className="stack">{messages}<fieldset className="stack shelf-management" disabled={busy}><legend className="sr-only">Book options</legend>
      <p className="muted" style={{ overflowWrap: 'anywhere' }}>{book.dir}</p>
      {!trash && !book.series && standalone.length > 1 && <div className="btn-row">
        <Button disabled={standalone[0].id === book.id} onClick={() => act(() => change('move', { id: book.id, direction: -1, scope: 'standalone' }, 'Book moved earlier.'))}>Move earlier</Button>
        <Button disabled={standalone.at(-1)?.id === book.id} onClick={() => act(() => change('move', { id: book.id, direction: 1, scope: 'standalone' }, 'Book moved later.'))}>Move later</Button>
      </div>}
      <div><Button onClick={() => act(async () => {
        await change('trash', { id: book.id, trashed: !trash }, trash ? 'Book restored.' : 'Book moved to Trash.'); setSelected(''); await refresh();
      })}>{trash ? 'Restore book' : 'Move book to Trash'}</Button></div>
      {book.missing && <div className="stack"><Field label="New book folder"><input className="input" value={folder} onChange={e => setFolder(e.target.value)} /></Field>
        <Button disabled={!folder.trim()} onClick={() => act(() => change('relocate', { id: book.id, dir: folder }, 'Folder reconnected.'))}>Reconnect folder</Button></div>}
      {!trash && !book.missing && <details><summary>Fork this book</summary><div className="stack">
        <Field label="New fork title" hint="Copies working files and approved passages into an independent book. Private recordings stay with the original."><input className="input" maxLength={300} value={forkTitle} onChange={e => setForkTitle(e.target.value)} /></Field>
        <Button disabled={!forkTitle.trim()} onClick={() => act(async () => { const r = await post<{ id: string }>('/library/fork', { id: book.id, title: forkTitle }); await load(); setSelected(r.id); setNotice('Independent book created.'); })}>Create fork</Button>
      </div></details>}
      {!trash && <section className="stack"><h3>Series membership</h3>
        <Field label="Series"><select className="select" value={series} onChange={e => { setSeries(e.target.value); setPreview(null); }}>
          <option value="">Standalone</option>{data?.series.filter(s => !s.archived || s.id === book.series).map(s => <option key={s.id} value={s.id}>{s.title}{!!s.archived && ' · Archived'}</option>)}
        </select></Field>
        {series && <Field label="Volume number"><input className="input" type="number" min={1} value={position} onChange={e => { setPosition(Number(e.target.value)); setPreview(null); }} /></Field>}
        <div><Button disabled={position < 1} onClick={() => act(async () => { setPreview(await post<SeriesChange>('/library/series/preview', { book: book.id, series: series || null, position: position - 1 })); })}>Preview membership change</Button></div>
        {preview && <div className="card stack"><h4>Proposed volume order</h4>{preview.volumes.map(v => <div key={v.id}><strong>{v.title}</strong><p>Before · {v.before.map(name).join(' → ') || 'Empty'}</p><p>After · {v.after.map(name).join(' → ') || 'Empty'}</p></div>)}
          {!preview.volumes.length && <p>This book stays standalone.</p>}
          <div><Button onClick={() => act(() => change('series/apply', preview, 'Series membership saved.'))}>Apply membership change</Button></div></div>}
      </section>}
    </fieldset>
    {!trash && !book.missing && <BackupPanel key={book.id + membership} book={book.id} series={book.series} />}
    {!trash && book?.series && !book.missing && <SeriesCanon key={book.id + membership + slot} book={book.id} />}
    </div></Dialog>}
    <RestoreArchive restored={load} />
    <details><summary>Manage series</summary><div className="stack">
      <Field label="New series title"><input className="input" value={seriesTitle} onChange={e => setSeriesTitle(e.target.value)} /></Field>
      <div><Button disabled={busy || !seriesTitle.trim()} onClick={() => act(async () => { await change('series', { title: seriesTitle }, 'Series created.'); setSeriesTitle(''); })}>Create series</Button></div>
      {data?.series.map(s => <div className="row" key={s.id}><span className="grow">{s.title}</span><Button disabled={busy} onClick={() => act(() => change('series/archive', { id: s.id, archived: !s.archived }, s.archived ? 'Series restored.' : 'Series archived.'))}>{s.archived ? 'Restore series' : 'Archive series'}</Button></div>)}
    </div></details>
    {!!data?.history.length && <details><summary>Library history</summary><ul>{data.history.map((event, i) => <li key={event.at + i}>{event.action} · {data.series.find(s => s.id === event.subject)?.title ?? name(event.subject)}</li>)}</ul></details>}
  </section>;
}

export function LibraryPage() {
  const [showNewBook, setShowNewBook] = useState(false);
  const [creating, setCreating] = useState(false);
  const closeNewBook = () => { if (!creating) setShowNewBook(false); };
  const { route, go, project } = useApp();
  return <main className="page"><div className="page-inner"><div className="page-head">
      <h1>Library</h1>
      <div className="actions">{!project && <Button onClick={() => go('dashboard')}>Back to welcome</Button>}
        <Button variant="primary" icon={<Plus aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setShowNewBook(true)}>New Book</Button></div>
    </div>
    {showNewBook && <Dialog title="New Book" onClose={closeNewBook}>
      <NewBookForm busy={creating} setBusy={setCreating} onCancel={closeNewBook} />
    </Dialog>}
    <LibraryPanel seriesId={route.id} /></div></main>;
}

export function WelcomeLibrary() {
  const [open, setOpen] = useState(false);
  return <section className="card stack"><div><Button aria-expanded={open} onClick={() => setOpen(!open)}>Manage library</Button></div>{open && <LibraryPanel />}</section>;
}
