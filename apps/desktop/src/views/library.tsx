import { useCallback, useEffect, useState } from 'react';
import type { LibraryView, SeriesChange } from '@quillgon/core';
import { Plus } from 'lucide-react';
import { NewBookForm } from './new-book-form';
import { Button, Dialog, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { BackupPanel, RestoreArchive } from './backups';
import { SeriesCanon } from './series-canon';

export function LibraryPanel() {
  const { refresh, go } = useApp();
  const [data, setData] = useState<LibraryView | null>(null);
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
  const load = useCallback(async () => { const d = await get<LibraryView>('/library'); setData(d); return d; }, []);
  useEffect(() => { load().catch(e => setError(String(e))); }, [load]);
  const books = data?.books.filter(b => !!b.trashed === trash) ?? [];
  const book = books.find(b => b.id === selected) ?? books[0];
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
  return <section className="stack lg" aria-label="Library">
    <div className="btn-row"><Button aria-pressed={!trash} onClick={() => setTrash(false)}>Bookshelf</Button><Button aria-pressed={trash} onClick={() => setTrash(true)}>Trash</Button></div>
    <p role="status">{busy ? 'Updating library…' : notice}</p>{error && <p role="alert">{error}</p>}
    {data && !books.length && <p>{trash ? 'Trash is empty.' : 'Open or create a book to add it to the shelf.'}</p>}
    {!!books.length && book && <fieldset className="card stack" disabled={busy}><legend>{trash ? 'Trashed books' : 'Books on the shelf'}</legend>
      <Field label="Book"><select className="select" value={book.id} onChange={e => setSelected(e.target.value)}>
        {books.map((b, i) => <option key={b.id} value={b.id}>{i + 1}. {b.title}{b.missing ? ' · Folder missing' : ''}</option>)}
      </select></Field>
      <p className="muted" style={{ overflowWrap: 'anywhere' }}>{book.dir}</p>
      {!trash && !book.missing && <div className="btn-row">
        <Button variant="primary" onClick={() => act(async () => { await post('/library/open', { id: book.id }); await refresh(); go('dashboard'); })}>Open selected book</Button>
        <Button disabled={books[0].id === book.id} onClick={() => act(() => change('move', { id: book.id, direction: -1 }, 'Book moved earlier.'))}>Move earlier</Button>
        <Button disabled={books.at(-1)?.id === book.id} onClick={() => act(() => change('move', { id: book.id, direction: 1 }, 'Book moved later.'))}>Move later</Button>
      </div>}
      <div><Button onClick={() => act(async () => {
        await change('trash', { id: book.id, trashed: !trash }, trash ? 'Book restored.' : 'Book moved to Trash.'); await refresh();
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
    </fieldset>}
    {!trash && book && !book.missing && <BackupPanel key={book.id + membership} book={book.id} series={book.series} />}
    {!trash && book?.series && !book.missing && <SeriesCanon key={book.id + membership + slot} book={book.id} />}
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
  const { route } = useApp(), [data,setData] = useState<LibraryView | null>(null),[error,setError] = useState('');
  useEffect(() => { if (route.id) get<LibraryView>('/library').then(setData,e => setError(e.message)); },[route.id]);
  const series = data?.series.find(s => s.id === route.id);
  return <main className="page"><div className="page-inner"><div className="page-head">
      <h1>Library</h1>
      <div className="actions"><Button variant="primary" icon={<Plus aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setShowNewBook(true)}>New Book</Button></div>
    </div>
    {showNewBook && <Dialog title="New Book" onClose={closeNewBook}>
      <NewBookForm busy={creating} setBusy={setCreating} onCancel={closeNewBook} />
    </Dialog>}
    {series && <section className="card stack"><h2>{series.title}</h2>{data?.books.filter(b => b.series === series.id && !b.trashed).sort((a,b) => a.position-b.position).map(b => <p key={b.id}>{b.position+1}. {b.title}</p>)}</section>}
    {error && <p role="alert">{error}</p>}<LibraryPanel /></div></main>;
}

export function WelcomeLibrary() {
  const [open, setOpen] = useState(false);
  return <section className="card stack"><div><Button aria-expanded={open} onClick={() => setOpen(!open)}>Manage library</Button></div>{open && <LibraryPanel />}</section>;
}
