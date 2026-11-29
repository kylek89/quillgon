import { useEffect,useState } from 'react';
import type { editorialCatalog,inspectEditorial,SceneCard } from '@quillgon/core';
import { get,post,put } from '../lib/api';
import { useApp } from '../lib/app';
import { Button,Field } from '../components/ui';
import { SavedSource } from '../components/saved-source';
import { useNavigationValue } from '../lib/navigation-state';

type Report=ReturnType<typeof inspectEditorial>;
type Category=Report['category'];type Scope=Report['scope'];
const categories:Category[]=['reader','continuity','critique','voice','setup-payoff','tension','narration'];
export function Editorial({initial}:{initial?:string}) {
  const {project,job,go}=useApp(),[open,setOpen]=useNavigationValue('editorial-open',!!initial),[catalog,setCatalog]=useState<ReturnType<typeof editorialCatalog>>([]);
  const [selected,setSelected]=useNavigationValue('editorial-id',initial ?? ''),[r,setR]=useState<Report|null>(null);
  const [category,setCategory]=useState<Category>('reader'),[scope,setScope]=useState<Scope>({kind:'book',id:null,edition:'working'});
  const [fid,setFid]=useNavigationValue('editorial-finding',''),[note,setNote]=useState(''),[decision,setDecision]=useState('deferred'),[original,setOriginal]=useState(''),[replacement,setReplacement]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{if(open)get<ReturnType<typeof editorialCatalog>>('/editorial').then(setCatalog,e=>setError(e.message));},[open]);
  useEffect(()=>{let live=true;if(selected)get<Report>('/editorial/'+selected).then(v=>{if(live)setR(v);},e=>{if(live)setError(e.message);});return()=>{live=false;};},[selected]);
  if(!project)return null;
  const chapters=project.structure.acts.flatMap(a=>a.chapters.map(c=>({...c,act:a.title})));
  const choices=scope.kind==='chapter' ? chapters.map((c,i)=>({id:c.id,title:(i+1)+'. '+c.title+' · '+c.act})) : scope.kind==='act' ? project.structure.acts : project.scenes.map(s=>({id:s.id,title:s.card.title}));
  const found=r?.findings.find(f=>f.id===fid);
  async function work(fn:()=>Promise<void>) {setBusy(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function run(kind:Category,s:Scope) {
    const v=await job<{id:string}>('/editorial',{category:kind,scope:s},'Editorial report');
    setCatalog(await get('/editorial'));setSelected(v.id);setFid('');
  }
  async function save(state:string) {
    if(!r || !found)return;const v=await post<{proposal:string|null}>('/editorial/'+r.id+'/findings/'+found.id,{state,basis:r.basis,note,original,replacement});
    setR(await get('/editorial/'+r.id));if(v.proposal)go('edits',v.proposal);
  }
  return <details open={open} onToggle={e=>setOpen(e.currentTarget.open)} className="card"><summary>Editorial reports and findings</summary>{open && <fieldset className="stack" disabled={busy}>
    <Field label="Editorial analysis"><select value={category} onChange={e=>setCategory(e.target.value as Category)}>{categories.map(c=><option key={c}>{c}</option>)}</select></Field>
    <Field label="Report edition"><select value={scope.edition} onChange={e=>setScope({...scope,edition:e.target.value as Scope['edition']})}><option value="working">Working manuscript</option><option value="approved">Approved edition</option><option value="outline">Outline</option></select></Field>
    <Field label="Report scope"><select value={scope.kind} onChange={e=>setScope({...scope,kind:e.target.value as Scope['kind'],id:null})}>{['book','act','chapter','scene'].map(k=><option key={k}>{k}</option>)}</select></Field>
    {scope.kind!=='book' && <Field label="Passages to assess"><select value={scope.id ?? ''} onChange={e=>setScope({...scope,id:e.target.value})}><option value="">Choose {scope.kind}</option>{choices.map(c=><option key={c.id} value={c.id}>{c.title} · {c.id}</option>)}</select></Field>}
    <Button disabled={scope.kind!=='book' && !scope.id} onClick={()=>work(()=>run(category,scope))}>Run scoped report</Button>
    <Field label="Saved editorial report"><select value={selected} onChange={e=>{setSelected(e.target.value);setFid('');}}><option value="">Choose a report</option>{catalog.map(c=><option key={c.id} value={c.id}>{c.label} · {c.category} · {new Date(c.at).toLocaleString()}</option>)}</select></Field>
    {r && r.id===selected && <><h3>{r.label}</h3><p>{r.scope.edition} · {r.category} · {r.sources.length} assessed passages · {r.findings.length} findings</p><Button onClick={()=>work(()=>run(r.category,r.scope))}>Rerun same scope</Button>
      <details><summary>Assessed sources</summary>{r.sources.map(s=><div key={s.scene}>{s.chapter} · {s.title} <SavedSource citation={s.citation}/></div>)}</details>
      {!r.findings.length && <p>No findings in these passages.</p>}
      {r.findings.map(f=><Button key={f.id} data-return-focus={'finding-'+f.id} onClick={()=>{setFid(f.id);setNote('');setOriginal('');setReplacement('');}}>{f.title} · {f.source.title}</Button>)}
      {found && <section className="card stack"><h4>{found.title}</h4><p>{found.detail}</p><SavedSource citation={found.source.citation} label="Read assessed words" />
        {r.log.filter(e=>e.finding===fid).map((e,i)=><p key={i}>{e.state} · {e.note}</p>)}{r.proposals.filter(p=>p.finding===fid).map(p=><Button key={p.id} onClick={()=>go('edits',p.id)}>Reopen correction · {p.states.join(', ')}</Button>)}
        <Field label="Finding decision"><select value={decision} onChange={e=>setDecision(e.target.value)}>{['open','intentional','deferred','resolved','propose'].map(v=><option key={v}>{v}</option>)}</select></Field>
        <Field label="Finding note"><textarea value={note} onChange={e=>setNote(e.target.value)} /></Field>
        {decision==='propose' && <><Field label="Exact words to correct"><textarea value={original} onChange={e=>setOriginal(e.target.value)}/></Field><Field label="Suggested replacement"><textarea value={replacement} onChange={e=>setReplacement(e.target.value)}/></Field></>}
        <Button disabled={!note.trim() || decision==='propose'&&!original} onClick={()=>work(()=>save(decision))}>{decision==='propose'?'Propose reviewed correction':'Save finding decision'}</Button></section>}
    </>}{error && <p role="alert">{error}</p>}<span role="status">{busy?'Working…':''}</span></fieldset>}</details>;
}
export function SceneNarration({id,card,onSaved}:{id:string;card:SceneCard;onSaved:()=>void}) {
  const [pov,setPov]=useState(card.narration?.pov_mode ?? ''),[tense,setTense]=useState(card.narration?.tense ?? ''),[message,setMessage]=useState('');
  return <details><summary>Scene narration</summary><div className="stack">
    <Field label="Scene viewpoint mode"><select value={pov} onChange={e=>setPov(e.target.value as typeof pov)}><option value="">Book default</option>{['first','third-limited','third-omniscient','multiple'].map(v=><option key={v}>{v}</option>)}</select></Field>
    <Field label="Scene narration tense"><select value={tense} onChange={e=>setTense(e.target.value as typeof tense)}><option value="">Book default</option><option>past</option><option>present</option></select></Field>
    <Button onClick={async()=>{try{await put('/editorial/scene/'+id+'/narration',{pov_mode:pov||undefined,tense:tense||undefined});onSaved();setMessage('Scene narration saved.');}catch(e){setMessage((e as Error).message);}}}>Save scene narration</Button><span role="status">{message}</span>
  </div></details>;
}
