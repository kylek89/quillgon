import { useEffect,useState } from 'react';
import type { readRippleTrace } from '@quillgon/core';
import { get } from '../lib/api';
import { Field } from '../components/ui';

type Trace=NonNullable<ReturnType<typeof readRippleTrace>>;
export function RippleTrace({id}:{id:string}) {
  const [open,setOpen]=useState(false),[event,setEvent]=useState<number | undefined>(),[scene,setScene]=useState('');
  const [data,setData]=useState<Trace | null | undefined>(),[error,setError]=useState('');
  useEffect(()=>{
    if (!open) return;
    let live=true;const params=new URLSearchParams();
    if(event!==undefined) params.set('event',String(event));if(scene) params.set('scene',scene);
    get<Trace|null>('/ripples/'+id+'/trace?'+params).then(v=>{if(live){setData(v);setError('');}},e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[open,id,event,scene]);
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Trace historical ripple</summary>
    {error && <p role="alert">{error}</p>}{data===null && <p>This earlier ripple has no saved graph snapshot.</p>}
    {open && data && <div className="card stack"><Field label="Recorded ripple event"><select value={data.ordinal} onChange={e=>{setEvent(Number(e.target.value));setScene('');}}>
      {data.initial && <option value="-1">Before the original edit</option>}{data.events.map((v,i)=><option key={i} value={i}>{i+1}. {v.action}{v.scene ? ' · '+v.scene : ''}</option>)}</select></Field>
      {data.events[data.ordinal]?.note && <p>{data.events[data.ordinal].note}</p>}
      {data.snapshot && <><Field label="Scene in the recorded graph"><select value={scene} onChange={e=>setScene(e.target.value)}><option value="">Choose a scene</option>{data.snapshot.scenes.map(s=><option key={s.id} value={s.id}>{s.title} · {s.id}</option>)}</select></Field>
        {data.passage!==null && <blockquote style={{whiteSpace:'pre-wrap'}}>{data.passage}</blockquote>}
        <details><summary>Dependency edges and facts</summary><ul>{data.snapshot.refs.filter(e=>!scene || [e.from,e.to].includes('scene:'+scene)).map((e,i)=><li key={i}>{e.from} → {e.to} · {e.field}</li>)}
        {data.snapshot.facts.filter(f=>!scene || f.scene===scene).map((f,i)=><li key={'f'+i}>{f.subject} · {f.predicate} · {f.object}</li>)}</ul></details>
        {(['added','removed'] as const).map(kind=><details key={kind}><summary>{data[kind].length} {kind} edges</summary><ul>{data[kind].map((e,i)=><li key={i}>{e.from} → {e.to} · {e.field}</li>)}</ul></details>)}</>}
    </div>}</details>;
}
