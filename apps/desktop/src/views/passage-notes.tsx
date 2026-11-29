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
  const [quote,setQuote] = useState('');
  useEffect(() => { let live = true; get<View>(url).then(v => { if (live) setView(v); },e => { if (live) setError(e.message); });
    return () => { live = false; }; },[url]);
  async function act(work: () => Promise<View>) { setBusy(true);setError('');try { setView(await work()); } catch(e) { setError((e as Error).message); } finally { setBusy(false); } }
  const matches: number[] = [];
  if (quote && view) for (let at = view.text.indexOf(quote); at !== -1; at = view.text.indexOf(quote,at+quote.length)) matches.push(at);
  function capture(el: HTMLTextAreaElement) {
    if (el.selectionEnd > el.selectionStart) setRange({ from: el.selectionStart,to: el.selectionEnd });
  }
  return <Dialog title="Passage notes and authorship" onClose={onClose} wide>{view && <fieldset className="stack" disabled={busy}>
    <Field label="Select words to annotate"><textarea className="textarea" rows={7} value={view.text} readOnly onSelect={e => capture(e.currentTarget)}
      onKeyUp={e => capture(e.currentTarget)} onMouseUp={e => capture(e.currentTarget)} /></Field>
    <Field label="Find exact words"><input value={quote} onChange={e => setQuote(e.target.value)} /></Field>
    {quote && <div className="btn-row">{matches.length ? matches.map((at,i) => <Button key={at} onClick={() => setRange({ from: at,to: at+quote.length })}>
      Select match {i+1} · character {at+1}</Button>) : <span>No matching words in this revision.</span>}</div>}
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
