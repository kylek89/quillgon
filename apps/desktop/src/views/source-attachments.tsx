import { useEffect, useRef, useState } from 'react';
import type { attachmentList, attachmentSubjects, chatPins, PassageCitation, searchAttachments } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { SavedSource } from '../components/saved-source';
import { downloadBookFile, get, post, put } from '../lib/api';

type Shelf = { attachments: ReturnType<typeof attachmentList>; subjects: ReturnType<typeof attachmentSubjects> };
type Pins = ReturnType<typeof chatPins>;
const pinRoute = '/sources/pins/book-director';
function encode(file: File) {
  return new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}
export function SourceAttachments({ onChange }: { onChange: () => void }) {
  const [shelf,setShelf] = useState<Shelf>({ attachments: [],subjects: [] }), [pins,setPins] = useState<Pins | null>(null);
  const [selected,setSelected] = useState(''), [subject,setSubject] = useState(''), [replace,setReplace] = useState(false);
  const [file,setFile] = useState<File | null>(null), [title,setTitle] = useState(''), [description,setDescription] = useState('');
  const [query,setQuery] = useState(''), [matches,setMatches] = useState<ReturnType<typeof searchAttachments>>([]);
  const [notice,setNotice] = useState(''), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    Promise.all([get<Shelf>('/sources'),get<Pins>(pinRoute)]).then(([s,p]) => { if (live) { setShelf(s); setPins(p); } },e => { if (live) setError(e.message); });
    return () => { live = false; };
  },[]);
  const entry = shelf.attachments.find(a => a.id === selected);
  async function act(fn: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function upload() {
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) throw new Error('Choose a file of up to 12 MB.');
    const result = await post<{ id: string }>('/sources/import',{ ...(replace && entry ? { id: entry.id,basis: entry.basis } : {}),
      filename: file.name,title: title.trim() || file.name,data: await encode(file),description });
    setShelf(await get<Shelf>('/sources')); setSelected(result.id); setFile(null); setTitle(''); setDescription(''); setReplace(false);
    if (chooser.current) chooser.current.value = '';
    onChange(); setNotice('Original file and searchable text saved.');
  }
  async function link(subjects: NonNullable<typeof entry>['subjects']) {
    if (!entry) return;
    await put('/sources/' + entry.id + '/subjects',{ basis: entry.basis,subjects });
    setShelf(await get<Shelf>('/sources')); setNotice('Source links saved.');
  }
  async function pin(c: PassageCitation) {
    if (!pins) return;
    const same = (p: PassageCitation) => p.revision === c.revision && p.start === c.start && p.end === c.end;
    const found = pins.pins.some(same);
    setPins(await put<Pins>(pinRoute,{ basis: pins.basis,pins: found ? pins.pins.filter(p => !same(p)) : [...pins.pins,c] }));
    setNotice(found ? 'Conversation pin removed.' : 'Pinned to Director Chat.');
  }
  const isPinned = (c: PassageCitation) => pins?.pins.some(p => p.revision === c.revision && p.start === c.start && p.end === c.end);
  return <section className="card stack" aria-label="Source files"><h3>Source files</h3>
    <Field label="Import original file"><input ref={chooser} type="file" accept=".md,.txt,.docx,.pdf,.png,.jpg,.jpeg,.webp" onChange={e => { const f = e.target.files?.[0]; setFile(f ?? null); setTitle(f?.name ?? ''); }} /></Field>
    {file && <><Field label="Source title"><input className="input" value={title} onChange={e => setTitle(e.target.value)} /></Field>
      {/\.(pdf|png|jpeg|jpg|webp)$/i.test(file.name) && <Field label="Description or transcription" hint="Used for images and PDFs without a text layer."><textarea className="textarea" value={description} onChange={e => setDescription(e.target.value)} /></Field>}
      {entry && <label><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> Add as a new version of the selected source</label>}
      <div><Button disabled={busy} onClick={() => act(upload)}>Import source</Button></div></>}
    {shelf.attachments.length > 0 && <>
      <Field label="Search source text"><input className="input" value={query} onChange={e => setQuery(e.target.value)} /></Field>
      <div><Button disabled={busy || !query.trim()} onClick={() => act(async () => { const items = await get<typeof matches>('/sources/search?q=' + encodeURIComponent(query)); setMatches(items); setNotice(items.length ? '' : 'No matching source text.'); })}>Find in sources</Button></div>
      {matches.map(m => <div key={m.citation.revision}><blockquote>{m.excerpt}</blockquote><SavedSource citation={m.citation} label={'Read match in ' + m.title} />
        <Button disabled={busy || !pins} onClick={() => act(() => pin(m.citation))}>{isPinned(m.citation) ? 'Unpin excerpt' : 'Pin excerpt to Director Chat'}</Button></div>)}
      <Field label="Saved source file"><select className="select" value={selected} onChange={e => { setSelected(e.target.value); setReplace(false); }}>
        <option value="">Choose a source</option>{shelf.attachments.map(a => <option key={a.id} value={a.id}>{a.versions.at(-1)?.filename} · {a.id.slice(-8)}</option>)}</select></Field>
    </>}
    {entry && <><h4>Linked subjects</h4>
      {entry.subjects.map(s => <div key={s.kind+s.id}>{s.kind} · {s.id} <Button disabled={busy} onClick={() => act(() => link(entry.subjects.filter(other => other !== s)))}>Remove link</Button></div>)}
      <Field label="Book subject"><select className="select" value={subject} onChange={e => setSubject(e.target.value)}><option value="">Choose a subject</option>
        {shelf.subjects.map(s => <option key={s.kind+s.id} value={s.kind+'/'+s.id}>{s.kind} · {s.title} · {s.id}</option>)}</select></Field>
      <div><Button disabled={busy || !subject} onClick={() => act(() => { const [kind,id] = subject.split('/'); return link([...entry.subjects,{ kind: kind as typeof entry.subjects[number]['kind'],id }]); })}>Link subject</Button></div>
      <h4>Source versions</h4>{entry.versions.map((v,i) => <article className="stack" key={v.at + i}><strong>{i+1}. {v.filename}</strong><small>{v.extraction === 'description' ? 'Author transcription or description' : 'Extracted text'} · {new Date(v.at).toLocaleString()}</small>
        <SavedSource citation={v.citation} /><div className="btn-row"><Button disabled={busy} onClick={() => act(() => downloadBookFile('/sources/' + entry.id + '/original/' + i,v.filename))}>Download original</Button>
          <Button disabled={busy || !pins} onClick={() => act(() => pin(v.citation))}>{isPinned(v.citation) ? 'Remove conversation pin' : 'Pin to Director Chat'}</Button></div></article>)}</>}
    <p role="status">{notice}</p>{error && <p role="alert">{error}</p>}
  </section>;
}
