import { useEffect, useState } from 'react';
import type { seriesWorkspace,seriesSource,seriesPassage,seriesRipples } from '@quillgon/core';
import { Button,Field } from '../components/ui';
import { get,put } from '../lib/api';

type Workspace = ReturnType<typeof seriesWorkspace>;
type Source = ReturnType<typeof seriesSource>;
type Passage = ReturnType<typeof seriesPassage>;
type Ripple = ReturnType<typeof seriesRipples>[number];
const entityKey = (v:{kind:string;id:string}) => v.kind + '/' + v.id;
export function SeriesCanon({book}:{book:string}) {
  const [open,setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)}><summary>Series canon and disclosure</summary>{open && <CanonEditor key={book} book={book} />}</details>;
}
function CanonEditor({book}:{book:string}) {
  const base = '/library/series/canon/' + book;
  const [data,setData] = useState<Workspace | null>(null),[volume,setVolume] = useState(''),[src,setSrc] = useState<Source | null>(null);
  const [scene,setScene] = useState(''),[passage,setPassage] = useState<Passage | null>(null),[through,setThrough] = useState('');
  const [local,setLocal] = useState(''),[foreign,setForeign] = useState(''),[disclosed,setDisclosed] = useState(''),[known,setKnown] = useState<string[]>([]);
  const [quote,setQuote] = useState(''),[occurrence,setOccurrence] = useState(0),[changes,setChanges] = useState<Ripple[]>([]),[replace,setReplace] = useState(''),[note,setNote] = useState('');
  const [error,setError] = useState(''),[busy,setBusy] = useState(false),[notice,setNotice] = useState('');
  useEffect(() => { let live = true; get<Workspace>(base).then(d => { if (live) setData(d); },e => { if (live) setError(e.message); });return () => { live = false; }; },[base]);
  useEffect(() => {
    let live = true;setSrc(null);setPassage(null);setScene('');setThrough('');setForeign('');setQuote('');
    if (volume) get<Source>(base + '/source/' + volume).then(d => { if (live) setSrc(d); },e => { if (live) setError(e.message); });
    return () => { live = false; };
  },[base,volume]);
  useEffect(() => {
    let live = true;setPassage(null);setQuote('');setOccurrence(0);
    if (scene && src) get<Passage>(base + '/source/' + src.id + '/' + scene + '?edition=' + src.edition).then(d => { if (live) setPassage(d); },e => { if (live) setError(e.message); });
    return () => { live = false; };
  },[base,src,scene]);
  async function work(fn:() => Promise<void>) { setBusy(true);setError('');setNotice('');try { await fn(); } catch(e) { setError((e as Error).message); } finally { setBusy(false); } }
  async function save(command:object) {
    const next = await put<Workspace>(base,{...command,basis:data!.basis});setData(next);setNotice('Series canon saved.');
    if (next.ripple) setChanges(await get<Ripple[]>(base + '/ripples')); else setChanges([]);
  }
  const starts:number[] = [];
  if (passage && quote.trim()) for (let p = passage.passage.indexOf(quote);p >= 0 && starts.length < 1000;p = passage.passage.indexOf(quote,p+quote.length)) starts.push(p);
  const choices = (items:{id:string;title:string}[]) => items.map(i => <option key={i.id} value={i.id}>{i.title} · {i.id}</option>);
  const subjects = (items:Source['entities']) => items.map(i => <option key={entityKey(i)} value={entityKey(i)}>{i.title} · {i.kind}</option>);
  return <fieldset className="stack" disabled={busy}>{data && <>
    <ul>{data.grants.map(g => <li key={g.volume}>Audience may know {data.earlier.find(b => b.id === g.volume)?.title ?? g.volume} through {g.through}. <Button onClick={() => work(() => save({action:'revoke',volume:g.volume}))}>Withdraw exposure</Button></li>)}</ul>
    {data.earlier.length ? <Field label="Earlier source volume"><select value={volume} onChange={e => {setVolume(e.target.value);setReplace('');}}><option value="">Choose a volume</option>{choices(data.earlier)}</select></Field> : <p>This is the first volume in the series.</p>}
    {src && <><Field label="Last approved scene available to this audience"><select value={through} onChange={e => setThrough(e.target.value)}><option value="">Choose a cutoff</option>{choices(src.scenes)}</select></Field>
      <Button disabled={!through} onClick={() => work(() => save({action:'grant',volume,edition:src.edition,through}))}>Set source exposure</Button>
      <Field label="Local series entity"><select value={local} onChange={e => setLocal(e.target.value)}><option value="">Choose local entity</option>{subjects(data.local.entities)}</select></Field>
      <Field label="Same entity in the earlier volume"><select value={foreign} onChange={e => setForeign(e.target.value)}><option value="">Choose earlier entity</option>{subjects(src.entities)}</select></Field>
      <Field label="Approved evidence scene"><select value={scene} onChange={e => setScene(e.target.value)}><option value="">Choose source scene</option>{choices(src.scenes.filter(s => data.grants.some(g => g.volume === volume && g.edition === src.edition && g.scenes.includes(s.id))))}</select></Field>
      {passage && <><Field label="Approved source passage"><textarea readOnly rows={6} value={passage.passage} onSelect={e => {const t=e.currentTarget;if(t.selectionEnd>t.selectionStart){const selected=t.value.slice(t.selectionStart,t.selectionEnd);setQuote(selected);setOccurrence(t.value.slice(0,t.selectionStart).split(selected).length-1);}}} /></Field>
        <Field label="Exact source words"><textarea value={quote} onChange={e => {setQuote(e.target.value);setOccurrence(0);}} /></Field>
        {starts.length>1 && <Field label="Passage occurrence"><select value={occurrence} onChange={e => setOccurrence(Number(e.target.value))}>{starts.map((n,i) => <option key={n} value={i}>{i+1} · character {n+1}</option>)}</select></Field>}
        <Field label="First local disclosure"><select value={disclosed} onChange={e => setDisclosed(e.target.value)}><option value="">Choose a scene</option>{choices(data.local.scenes)}</select></Field>
        <fieldset><legend>Who learns this at disclosure?</legend>{data.local.entities.filter(e => e.kind==='character').map(c => <label key={c.id}><input type="checkbox" checked={known.includes(c.id)} onChange={e => setKnown(e.target.checked ? [...known,c.id] : known.filter(k => k !== c.id))} />{c.title} </label>)}</fieldset>
        <Button disabled={starts[occurrence] === undefined || !local || !foreign || !disclosed} onClick={() => work(async () => {await save({action:'link',volume,edition:src.edition,scene,start:starts[occurrence],end:starts[occurrence]+quote.length,local:data.local.entities.find(e => entityKey(e)===local),sourceEntity:src.entities.find(e => entityKey(e)===foreign),disclosed,known,replaces:replace || undefined,note});setReplace('');})}>{replace ? 'Accept replacement evidence' : 'Link approved evidence'}</Button></>}
    </>}
    <h3>Accepted series evidence</h3>{data.entries.map(e => <details key={e.id}><summary>{e.title} · {e.local.id}</summary><blockquote>{data.evidence.find(v => v.id===e.id)?.quote}</blockquote><p>First disclosed at {e.disclosed}. Known by {e.known.join(', ') || 'no named viewpoint'}. Source revision {e.revision.slice(0,12)}.</p></details>)}
    <label><input type="checkbox" checked={data.ripple} onChange={e => work(() => save({action:'ripple',enabled:e.target.checked}))} /> Review changes from earlier volumes</label>
    {data.ripple && <><Button onClick={() => work(async () => {setChanges(await get<Ripple[]>(base + '/ripples'));setNotice('Compared with current approved source editions.');})}>Preview cross-volume changes</Button>
      <Field label="Series decision reason"><input value={note} onChange={e => setNote(e.target.value)} /></Field>
      {changes.map(r => <section key={r.id} className="card"><h4>{r.title}</h4><blockquote>{r.oldQuote}</blockquote><p>Changed approval {r.revision.slice(0,12)} · {r.decision?.action ?? 'Awaiting review'}</p>
        {(['keep','defer'] as const).map(choice => <Button key={choice} disabled={!note.trim()} onClick={() => work(() => save({action:'decide',id:r.id,revision:r.revision,choice,note}))}>{choice === 'keep' ? 'Keep earlier evidence' : 'Defer decision'}</Button>)}
        <Button onClick={() => {const e=data.entries.find(v=>v.id===r.id)!;setVolume(r.volume);setReplace(r.id);setLocal(entityKey(e.local));setDisclosed(e.disclosed);setKnown(e.known);setNotice('Set the new edition’s exposure, then select its replacement words.');}}>Review replacement</Button></section>)}</>}
    {data.decisions.length>0 && <details><summary>Series decision history</summary><ul>{data.decisions.map((d,i) => <li key={i}>{d.action} · {d.note} · {d.at}</li>)}</ul></details>}
  </>}{error && <p role="alert">{error}</p>}<p role="status">{busy ? 'Saving…' : notice}</p></fieldset>;
}
