import { useEffect, useState } from 'react';
import type { ApprovedRevision, sceneApproval, StoryStartPolicy } from '@quillgon/core';
import { Button, Dialog, Field } from '../components/ui';
import { get, post, put } from '../lib/api';

type Form = ReturnType<typeof sceneApproval>;
function Boundary({ record }: { record: ApprovedRevision }) {
  const start = record.start;
  return <section className="stack"><p>{record.chapterTitle} · Scene {record.sceneNumber} · {record.card.pov} · {record.tense} tense</p>
    {start && <><p>{start.from ? 'Enters from ' + start.from.title + ' · ' + start.from.revision.slice(0,10) : 'Starts at the story opening'}</p>
      {start.policy.facts && <p>{start.policy.facts}</p>}
      {start.enteringCast.map(c => <details key={c.id}><summary>{c.name} entering the scene</summary>
        <dl>{Object.entries(c.traits).map(([k,v]) => <div key={k}><dt>{k.replaceAll('_',' ')}</dt><dd>{v}</dd></div>)}</dl></details>)}</>}
    <article style={{ whiteSpace: 'pre-wrap' }}>{record.passage}</article></section>;
}
export function SceneApproval({ scene,onClose,onAccepted }: { scene: string;onClose: () => void;onAccepted: () => void }) {
  const base = '/edition/scenes/' + scene;
  const [form,setForm] = useState<Form | null>(null), [scope,setScope] = useState<'book'|'scene'>('scene');
  const [policy,setPolicy] = useState<StoryStartPolicy | null>(null), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const [title,setTitle] = useState(''),[passage,setPassage] = useState(''),[selected,setSelected] = useState('');
  const [notice,setNotice] = useState('');
  const [source,setSource] = useState<ApprovedRevision | null>(null);
  useEffect(() => {
    let live = true; setSource(null);
    if (selected) get<ApprovedRevision>(base + '/explore/' + selected).then(v => { if (live) setSource(v); },e => { if (live) setError(e.message); });
    return () => { live = false; };
  },[selected,base,form]);
  useEffect(() => {
    let live = true;
    get<Form>(base + '/review').then(v => { if (live) { setForm(v); setPolicy(v.start.policy); } }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  },[base]);
  async function run(work: () => Promise<Form>,message: string) {
    setBusy(true); setError('');
    try { const next = await work(); setForm(next); setNotice(message); }
    catch(e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const draft = form?.alternatives.find(a => a.id === selected);
  return <Dialog title="Scene approval" onClose={onClose} wide><div className="stack">
    {form && policy && <>
      <h3>Working passage</h3>
      {form.candidate ? <><Boundary record={form.candidate.record} /><Button disabled={busy || form.approved?.revision === form.candidate.revision} onClick={() => run(async () => {
        await post(base + '/approve',{ revision: form.candidate!.revision }); onAccepted(); return get<Form>(base + '/review');
      },'The reviewed passage and its starting evidence were approved.')}>Accept reviewed passage</Button></> : <p>This scene has no working passage yet.</p>}
      {form.approved && <details><summary>Last approved passage and entering cast</summary><Boundary record={form.approved.record} /></details>}
      {form.status === 'approved' && <div><Button disabled={busy} onClick={() => run(async () => {
        await post('/scenes/' + scene + '/status',{ status: 'draft' }); onAccepted(); return get<Form>(base + '/review');
      },'The scene is open for drafting. Its last approved edition is saved.')}>Return scene to draft</Button></div>}
      <details><summary>Story start and continuity sources</summary><fieldset className="stack" disabled={busy}>
        <Field label="Apply starting policy to"><select className="select" value={scope} onChange={e => {
          const s = e.target.value as 'scene'|'book'; setScope(s); setPolicy((s === 'scene' ? form.scenePolicy : form.bookPolicy) ?? { ...form.start.policy,mode: 'previous',entering: null });
        }}><option value="scene">This scene</option><option value="book">Book default</option></select></Field>
        <Field label="Scene starts from"><select className="select" value={policy.mode} onChange={e => setPolicy({ ...policy,mode: e.target.value as StoryStartPolicy['mode'],entering: null })}>
          <option value="opening">Story opening</option><option value="previous">Previous approved scene for this viewpoint</option>
          {scope === 'scene' && <option value="named">Choose an earlier approved scene</option>}</select></Field>
        {policy.mode === 'named' && <Field label="Entering scene"><select value={policy.entering ?? ''} onChange={e => setPolicy({ ...policy,entering: e.target.value || null })}>
          <option value="">Choose a scene</option>{form.eligible.map(o => <option key={o.id} value={o.id}>{o.title} · {o.id}</option>)}</select></Field>}
        <Field label="Starting facts"><textarea value={policy.facts} onChange={e => setPolicy({ ...policy,facts: e.target.value })} /></Field>
        <label><input type="checkbox" checked={policy.useCharacters} onChange={e => setPolicy({ ...policy,useCharacters: e.target.checked })} /> Use entering character profiles and voices</label>
        <label><input type="checkbox" checked={policy.usePassage} onChange={e => setPolicy({ ...policy,usePassage: e.target.checked })} /> Use the approved entering passage</label>
        <div className="btn-row"><Button onClick={() => run(() => put<Form>(base + '/start',{ scope,basis: form.basis,policy }),'Starting policy saved.')}>Save starting policy</Button>
          <Button onClick={() => run(async () => { const v = await put<Form>(base + '/start',{ scope,basis: form.basis,policy: null }); setPolicy(v.start.policy); return v; },'Starting policy removed.')}>Clear override</Button></div>
      </fieldset></details>
      <details><summary>Exploratory drafts</summary><fieldset className="stack" disabled={busy}>
        <p>Try another version here. The working passage and approved reading copy change when you accept it.</p>
        <Field label="Choose an exploratory draft"><select value={selected} onChange={e => {
          const a = form.alternatives.find(v => v.id === e.target.value); setSelected(a?.id ?? ''); setTitle(a?.title ?? ''); setPassage(a?.passage ?? '');
        }}><option value="">New alternative</option>{form.alternatives.map(a => <option key={a.id} value={a.id}>{a.title} · {a.accepted ? 'Accepted' : 'Provisional'}</option>)}</select></Field>
        <Field label="Alternative title"><input value={title} disabled={!!draft?.accepted} onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="Experimental passage"><textarea rows={8} value={passage} disabled={!!draft?.accepted} onChange={e => setPassage(e.target.value)} /></Field>
        {source && <details><summary>Starting state saved with this alternative</summary><Boundary record={source} /></details>}
        <div className="btn-row"><Button disabled={!title.trim() || !passage.trim() || !!draft?.accepted} onClick={() => run(async () => {
          const v = await post<Form>(base + '/explore',{ id: draft?.id,previous: draft?.candidate,basis: form.basis,title,passage });
          setSelected(draft?.id ?? v.alternatives[0].id); return v;
        },'Provisional draft saved.')}>Save exploratory draft</Button>
        {draft && !draft.accepted && <Button disabled={draft.passage !== passage.trim() || draft.title !== title.trim() || draft.basis !== form.basis} onClick={() => run(async () => {
          const v = await post<Form>(base + '/explore/' + draft.id,{ revision: draft.candidate }); onAccepted(); return v;
        },'The alternative is now the approved passage.')}>Accept this alternative</Button>}</div>
        {draft && !draft.accepted && draft.basis !== form.basis && <p>The passage or its entering state changed. Review the current scene and save the alternative again to use that starting point.</p>}
      </fieldset></details>
    </>}
    {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
  </div></Dialog>;
}
