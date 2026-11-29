import {useEffect,useState} from 'react';
import type {procedures} from '@quillgon/core';
import {get,put} from '../lib/api';
import {Button,Field} from '../components/ui';
import {SavedSource} from '../components/saved-source';

type Settings=ReturnType<typeof procedures>;
export function Procedures() {
  const [data,setData]=useState<Settings|null>(null),[selected,setSelected]=useState(''),[task,setTask]=useState('book'),[date,setDate]=useState('');
  const [topic,setTopic]=useState(''),[words,setWords]=useState(''),[reason,setReason]=useState(''),[replace,setReplace]=useState<string[]>([]);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState(false);
  useEffect(()=>{if(open)get<Settings>('/procedures').then(setData,e=>setError(e.message));},[open]);
  const rule=data?.rules.find(r=>r.id===selected);
  function choose(id:string) {
    const v=data?.rules.find(r=>r.id===id);
    setSelected(id);setTopic(v?.topic ?? '');setWords(v?.instruction ?? '');setTask(v?.task ?? 'book');setDate(v?.reviewBy ?? '');setReason('');setReplace([]);
  }
  async function save(action:string,extra:object={}) {
    setBusy(true);setError('');setNotice('');
    try {const v=await put<Settings>('/procedures',{action,basis:data!.basis,id:selected,topic,instruction:words,task,reason,replace,reviewBy:date || null,...extra});
      setData(v);setNotice('Instruction review saved.');if(['create','revise','infer'].includes(action)){const r=v.rules.at(-1)!;setSelected(r.id);setWords(r.instruction);setTopic(r.topic);}
      setReplace([]);
    } catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <details className="card" onToggle={e=>setOpen(e.currentTarget.open)}><summary>Author instructions and learned preferences</summary>{open && data && <fieldset disabled={busy} className="stack">
    {data.suggestions.map(s=><div key={s.id}><strong>{s.title}</strong><p>{s.evidence}</p><Button onClick={()=>save('infer',{suggestion:s.id})}>Review this edit pattern</Button></div>)}
    <Field label="Instruction version"><select value={selected} onChange={e=>choose(e.target.value)}><option value="">New instruction</option>{data.rules.map(r=><option key={r.id} value={r.id}>{r.topic} · {r.state}{r.stale?' · review overdue':''} · {r.at.slice(0,10)}</option>)}</select></Field>
    <Field label="Instruction topic"><input value={topic} onChange={e=>setTopic(e.target.value)} /></Field>
    <Field label="Author instruction"><textarea maxLength={400} value={words} onChange={e=>setWords(e.target.value)} /></Field>
    <Field label="Use this instruction for"><select value={task} onChange={e=>setTask(e.target.value)}><option value="book">All tasks in this book</option><option value="draft">Writing new scenes</option><option value="revision">Revising scenes</option><option value="director">Director conversations</option></select></Field>
    <Field label="Review by"><input type="date" value={date} onChange={e=>setDate(e.target.value)} /></Field><Field label="Instruction decision reason"><textarea value={reason} onChange={e=>setReason(e.target.value)}/></Field>
    <Button disabled={!reason.trim() || !words.trim() || !topic.trim()} onClick={()=>save(rule?'revise':'create')}>{rule?'Propose revised instruction':'Propose instruction'}</Button>
    {rule && <><p>{rule.state} · {rule.origin==='author'?'Author supplied':'Inferred from edits'} · {Math.round(rule.confidence*100)}% confidence · {rule.lastUsed?'Last used '+new Date(rule.lastUsed).toLocaleString():'Awaiting first use'}{rule.stale?' · Review overdue':''}</p>
      <SavedSource citation={rule.source} label="Read instruction evidence"/>
      {data.rules.filter(r=>r.id!==rule.id && r.state==='active' && (r.topic.toLowerCase()===rule.topic.toLowerCase() || data.history.some(h=>h.id===rule.id && h.prior===r.id))).map(r=><label key={r.id}><input type="checkbox" checked={replace.includes(r.id)} onChange={e=>setReplace(e.target.checked?[...replace,r.id]:replace.filter(id=>id!==r.id))}/>Replace “{r.instruction}”</label>)}
      {(rule.state==='pending'?['accept','reject']:rule.state==='active'?['retract']:['restore']).map(action=><Button key={action} disabled={!reason.trim()} onClick={()=>save(action)}>{action[0].toUpperCase()+action.slice(1)} instruction</Button>)}
      <details><summary>Instruction history</summary><ul>{data.history.filter(h=>h.id===rule.id).map((h,i)=><li key={i}>{h.action} · {h.reason} · {h.at}</li>)}</ul></details></>}
  </fieldset>}{error && <p role="alert">{error}</p>}<span role="status">{notice}</span></details>;
}
