import { useEffect,useState } from 'react';
import type { contextHistory,getContext,RetrievalPolicy,SourceText } from '@quillgon/core';
import { useApp } from '../lib/app';
import { get,post,put } from '../lib/api';
import { Button,Field } from '../components/ui';
import { SavedSource } from '../components/saved-source';
type Topic = { kind: SourceText['kind'];key: string;title: string };
type Saved = ReturnType<typeof getContext> & { assigned: string | null };
const key = (v: { kind: string;key: string }) => v.kind + '/' + v.key;
export function ContextInspector({ topics,onUse,active }: { topics: Topic[];onUse: (id?: string) => void;active?: string }) {
  const { project } = useApp();
  const [policy,setPolicy] = useState<RetrievalPolicy>({ perspective:'pov',edition:'approved',scene:project?.scenes[0]?.id ?? null,budget:500,pins:[],exclude:[],lexicalOnly:false });
  const [query,setQuery] = useState(''),[chosen,setChosen] = useState(''),[runs,setRuns] = useState<ReturnType<typeof contextHistory>>([]);
  const [current,setCurrent] = useState<Saved | null>(null),[busy,setBusy] = useState(false),[error,setError] = useState('');
  const patch = (p: Partial<RetrievalPolicy>) => setPolicy(v => ({ ...v,...p }));
  useEffect(() => { let live = true;get<ReturnType<typeof contextHistory>>('/context').then(v => { if (live) setRuns(v); },e => { if (live) setError(e.message); });return () => { live = false; }; },[]);
  async function show(id: string) { const v = await get<Saved>('/context/' + id);setCurrent(v);return v; }
  async function work(fn: () => Promise<void>) { setBusy(true);setError('');try { await fn(); } catch(e) { setError((e as Error).message); } finally { setBusy(false); } }
  const available = [...topics,...(project?.scenes ?? []).flatMap(s => [{ kind:'scene' as const,key:s.id,title:s.card.title },{ kind:'approved' as const,key:s.id,title:s.card.title }])];
  const selected = available.find(v => key(v) === chosen);
  return <details><summary>Inspect writing context</summary><fieldset className="card stack" disabled={busy}>
    <Field label="Context question"><input value={query} onChange={e => setQuery(e.target.value)} /></Field>
    <Field label="Context perspective"><select value={policy.perspective} onChange={e => patch({ perspective:e.target.value as RetrievalPolicy['perspective'] })}>
      <option value="pov">Viewpoint character</option><option value="reader">Reader</option><option value="author">Author</option></select></Field>
    <Field label="Context edition"><select value={policy.edition} onChange={e => patch({ edition:e.target.value as RetrievalPolicy['edition'] })}><option value="approved">Approved manuscript</option><option value="working">Working manuscript</option></select></Field>
    <Field label="Entering scene"><select value={policy.scene ?? ''} onChange={e => patch({ scene:e.target.value || null })}><option value="">Whole book</option>
      {project?.scenes.map((s,i) => <option key={s.id} value={s.id}>{i+1}. {s.card.title} · {s.id}</option>)}</select></Field>
    <Field label="Excerpt budget in estimated tokens"><input type="number" min={24} max={4000} value={policy.budget} onChange={e => patch({ budget:Number(e.target.value) })} /></Field>
    <label><input type="checkbox" checked={policy.lexicalOnly} onChange={e => patch({ lexicalOnly:e.target.checked })} /> Use exact words and links for ranking</label>
    <Field label="Source to pin or exclude"><select value={chosen} onChange={e => setChosen(e.target.value)}><option value="">Choose a source</option>{available.map(t =>
      <option key={key(t)} value={key(t)}>{t.kind} · {t.title} · {t.key}</option>)}</select></Field>
    {(['pins','exclude'] as const).map(k => <div className="btn-row" key={k}><Button disabled={!selected || policy[k].some(v => key(v) === chosen)} onClick={() => {
      if (selected) patch({ [k]:[...policy[k],{ kind:selected.kind,key:selected.key }] });
    }}>{k === 'pins' ? 'Pin if eligible' : 'Exclude source'}</Button>{policy[k].map(v => <Button key={key(v)} onClick={() => patch({ [k]:policy[k].filter(t => key(t) !== key(v)) })}>Remove {key(v)}</Button>)}</div>)}
    <div><Button disabled={!query.trim() || policy.perspective !== 'author' && !policy.scene} onClick={() => work(async () => {
      const next = await post<{ id: string }>('/context',{ policy,query });await show(next.id);setRuns(await get('/context'));
    })}>Review retrieved passages</Button></div>
    {runs.length > 0 && <Field label="Saved context"><select value={current?.id ?? ''} onChange={e => { if (e.target.value) void work(async () => { const v = await show(e.target.value);setPolicy(v.policy);setQuery(v.query); }); }}>
      <option value="">Choose a previous request</option>{runs.map(r => <option key={r.id} value={r.id}>{r.query} · {r.at}</option>)}</select></Field>}
    {current && <section className="stack" aria-label="Retrieved passages"><h3>{current.query}</h3><p>{current.used} of {current.policy.budget} estimated excerpt tokens · {current.ranking}</p>
      {current.slots.map((s,i) => <article className="stack" key={i}><strong>{s.title}</strong><small>{s.reason} · {s.boundary}</small><blockquote>{current.passages[i]}</blockquote><SavedSource citation={s.citation} label={'Read context source ' + (i+1)} /></article>)}
      <div className="btn-row"><Button onClick={() => onUse(active === current.id ? undefined : current.id)}>{active === current.id ? 'Clear chat context' : 'Use this context for chat'}</Button>
        {current.policy.scene && current.policy.perspective !== 'author' && <Button onClick={() => work(async () => {
          await put('/context/' + current.id,{ use:current.assigned !== current.id,previous:current.assigned });await show(current.id);
        })}>{current.assigned === current.id ? 'Remove scene writer policy' : 'Use this policy for the scene writer'}</Button>}</div></section>}
    {error && <p role="alert">{error}</p>}
  </fieldset></details>;
}
