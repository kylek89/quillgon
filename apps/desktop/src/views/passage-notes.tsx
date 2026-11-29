import { useEffect,useState } from 'react';
import type { passageNotes } from '@quillgon/core';
import { Button,Dialog,Field } from '../components/ui';
import { SavedSource } from '../components/saved-source';
import { get,post,put } from '../lib/api';

type View = ReturnType<typeof passageNotes>;
export function PassageNotes({ scene,selection,onClose }: { scene: string;selection: { from: number;to: number };onClose: () => void }) {
  const url = '/edition/scenes/' + scene + '/notes';
  const [view,setView] = useState<View | null>(null),[range,setRange] = useState(selection),[text,setText] = useState('');
  const [error,setError] = useState(''),[busy,setBusy] = useState(false);
  useEffect(() => { let live = true; get<View>(url).then(v => { if (live) setView(v); },e => { if (live) setError(e.message); });
    return () => { live = false; }; },[url]);
  async function act(work: () => Promise<View>) { setBusy(true);setError('');try { setView(await work()); } catch(e) { setError((e as Error).message); } finally { setBusy(false); } }
  return <Dialog title="Passage notes and authorship" onClose={onClose} wide>{view && <fieldset className="stack" disabled={busy}>
    <Field label="Select words to annotate"><textarea className="textarea" rows={7} value={view.text} readOnly onSelect={e => {
      const { selectionStart: from,selectionEnd: to } = e.currentTarget;
      if (to > from) setRange({ from,to });
    }} onKeyUp={e => { if (e.currentTarget.selectionEnd > e.currentTarget.selectionStart) setRange({ from: e.currentTarget.selectionStart,to: e.currentTarget.selectionEnd }); }}
    onMouseUp={e => { if (e.currentTarget.selectionEnd > e.currentTarget.selectionStart) setRange({ from: e.currentTarget.selectionStart,to: e.currentTarget.selectionEnd }); }} /></Field>
    {range.to > range.from && <blockquote>{view.text.slice(range.from,range.to)}</blockquote>}
    <Field label="Passage note"><textarea className="textarea" value={text} onChange={e => setText(e.target.value)} /></Field>
    <div><Button disabled={!text.trim() || range.to <= range.from} onClick={() => act(async () => {
      const result = await post<View>(url,{ revision: view.source.revision,start: range.from,end: range.to,text }); setText(''); return result;
    })}>Save passage note</Button></div>
    {view.notes.map(n => <article className="card stack" key={n.id}><h4>{n.text}</h4><blockquote>{n.quote}</blockquote>
      <p>{n.history.at(-1)?.state === 'open' ? 'Open' : 'Resolved'}{n.stale ? ' · Earlier revision' : ''}</p>
      <SavedSource citation={n.anchor} label="Read annotated words" />
      <Button onClick={() => act(() => put<View>(url + '/' + n.id,{ basis: n.basis,state: n.history.at(-1)?.state === 'open' ? 'resolved' : 'open' }))}>
        {n.history.at(-1)?.state === 'open' ? 'Resolve note' : 'Reopen note'}</Button></article>)}
    <details><summary>Passage authorship</summary>{view.authorship.map(v => <p key={v.start}><strong>{v.by}</strong> · {view.text.slice(v.start,v.end)}</p>)}</details>
  </fieldset>}{error && <p role="alert">{error}</p>}</Dialog>;
}
