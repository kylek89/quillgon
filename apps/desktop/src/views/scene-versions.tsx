import { useEffect, useState } from 'react';
import type { SceneIdentity } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { downloadBookFile, get, post } from '../lib/api';
import { useApp } from '../lib/app';

interface Item { id: string; title: string; placed: boolean; duplicate: boolean }
interface VersionView { id: string; title: string; basis: string; hasText: boolean; duplicate: boolean; identity: SceneIdentity | null; approved: { revision: string } | null }
interface Passage { title: string; passage: string }

function VersionList({ initial }: { initial?: string }) {
  const { go, refresh } = useApp();
  const [items, setItems] = useState<Item[]>([]), [selected, setSelected] = useState(initial ?? '');
  const [view, setView] = useState<VersionView | null>(null), [bump, setBump] = useState(0);
  const [name, setName] = useState(''), [place, setPlace] = useState(false), [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<Passage | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    get<Item[]>('/versions').then(all => { if (live) { setItems(all); setSelected(s => s || all[0]?.id || ''); } }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [bump]);
  useEffect(() => {
    let live = true; setView(null); setSource(null); setName(''); setPlace(false); setFile(null);
    if (selected) get<VersionView>('/versions/scenes/' + selected).then(v => { if (live) setView(v); }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [selected, bump]);
  async function act(fn: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function update(action: string, extra: object = {}) {
    const next = await post<VersionView>('/versions/scenes/' + selected, { action, basis: view?.basis, ...extra });
    setSelected(next.id); setBump(i => i + 1); setNotice(action === 'copy' ? 'Independent scene saved.' : action === 'import' ? 'Original imported.' : 'Original revision saved.');
    await refresh();
  }
  function openRevision(file: string, hash: string) { return get<Passage>('/versions/files/' + file + '/' + hash).then(setSource); }
  const identity = view?.identity;
  return <fieldset className="card stack" disabled={busy}><legend>Scene files</legend>
    <Field label="Scene file"><select className="select" value={selected} onChange={e => setSelected(e.target.value)}>
      {items.map(i => <option key={i.id} value={i.id}>{i.title} · {i.id}{i.duplicate ? ' · Copied identity' : !i.placed ? ' · Unplaced' : ''}</option>)}</select></Field>
    {view && <>{view.duplicate ? <p>This folder shares another scene’s identity. Separate the copy to edit it independently.</p> : identity ? <>
      <p>File identity · {identity.file}</p><div className="btn-row">
        <Button onClick={() => act(() => openRevision(identity.file, identity.original))}>Read original revision</Button>
        <Button onClick={() => act(() => openRevision(identity.file, identity.working))}>Read working revision</Button>
        {view.approved && <Button onClick={() => act(() => get<{ card: { title: string }; passage: string }>('/edition/revisions/' + view.approved!.revision).then(r => setSource({ title: r.card.title, passage: r.passage })))}>Read approved revision</Button>}
        {identity.parent && <Button onClick={() => act(() => openRevision(identity.parent!.file, identity.parent!.revision))}>Read source of copy</Button>}
        {identity.sourceHash && <Button onClick={() => act(() => downloadBookFile('/versions/scenes/' + selected + '/original', identity.importName ?? 'original.txt'))}>Download original file</Button>}
      </div>
      {identity.history.length > 1 && <details><summary>Working revision history</summary><ol>{identity.history.map((r, i) => <li key={i}><Button onClick={() => act(() => openRevision(identity.file, r))}>Revision {i + 1} · {r.slice(0, 10)}</Button></li>)}</ol></details>}
    </> : <div><Button onClick={() => act(() => update('track'))}>Save original revision</Button></div>}
    {!view.duplicate && !identity && !view.hasText && <><Field label="Original text or Markdown"><input type="file" accept=".txt,.md,.markdown" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
      <div><Button disabled={!file} onClick={() => act(async () => {
        if (!file) return;
        if (file.size > 8 * 1024 * 1024) throw new Error('Choose a file of up to 8 MiB.');
        const reader = new FileReader();
        const url = await new Promise<string>((resolve, reject) => { reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
        await update('import', { filename: file.name, data: url.slice(url.indexOf(',') + 1) });
      })}>Import original</Button></div></>}
    <Field label="Independent scene title"><input className="input" value={name} maxLength={300} onChange={e => setName(e.target.value)} /></Field>
    <label><input type="checkbox" checked={place} onChange={e => setPlace(e.target.checked)} /> Place after the source in the outline</label>
    <div className="btn-row"><Button disabled={!name.trim()} onClick={() => act(() => update('copy', { title: name, place }))}>{view.duplicate ? 'Separate this copy' : 'Make independent copy'}</Button>
      {!view.duplicate && <Button onClick={() => go('scene', selected)}>Open scene editor</Button>}</div></>}
    {source && <article className="stack"><h3>{source.title}</h3><div style={{ whiteSpace: 'pre-wrap' }}>{source.passage}</div></article>}
    <span role="status">{notice}</span>{error && <p role="alert">{error}</p>}
  </fieldset>;
}

export function SceneVersions({ initial }: { initial?: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)}><summary>Scene versions and copies</summary>{open && <VersionList initial={initial} />}</details>;
}
