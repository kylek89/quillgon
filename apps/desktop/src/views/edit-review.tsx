import { useEffect, useState } from 'react';
import type { editSource, inspectEdit, listEdits } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { useApp } from '../lib/app';
import { get, post } from '../lib/api';
import { SavedSource } from '../components/saved-source';

type Source = ReturnType<typeof editSource>;
type Proposal = ReturnType<typeof inspectEdit>;
type Patch = Omit<Proposal['groups'][number]['changes'][number], 'removedWords' | 'addedWords'>;
type DraftGroup = { title: string; changes: Patch[] };

function Composer() {
  const { project, go } = useApp();
  const available = project?.scenes.filter(s => s.words > 0) ?? [];
  const [scene,setScene] = useState(available[0]?.id ?? ''), [source,setSource] = useState<Source | null>(null);
  const [span,setSpan] = useState([0,0]), [replacement,setReplacement] = useState(''), [reason,setReason] = useState('');
  const [title,setTitle] = useState(''), [group,setGroup] = useState(''), [groups,setGroups] = useState<DraftGroup[]>([]);
  const [error,setError] = useState(''), [busy,setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setSource(null); setReplacement(''); setReason('');
    if (scene) get<Source>('/edits/source/' + scene).then(s => {
      if (live) { setSource(s); setSpan([0,s.passage.length]); }
    }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [scene]);
  const selected = source?.passage.slice(span[0],span[1]) ?? '';
  function add() {
    if (!source) return;
    const name = group.trim() || source.title || scene;
    const patch = { scene, file: source.file, revision: source.revision, cardBasis: source.cardBasis,
      start: span[0], end: span[1], original: selected, replacement, reason };
    setGroups(items => {
      const match = items.find(g => g.title === name);
      return match ? items.map(g => g === match ? { ...g, changes: [...g.changes,patch] } : g) : [...items,{ title: name, changes: [patch] }];
    });
    setGroup(''); setReplacement(''); setReason(''); setError('');
  }
  async function save() {
    setBusy(true); setError('');
    try { const p = await post<Proposal>('/edits',{ title,groups }); go('edits',p.id); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="card stack" aria-label="Create edit proposal"><h2>Create edit proposal</h2>
    {error && <p role="alert">{error}</p>}
    {!available.length ? <p>Draft a scene to propose a passage edit.</p> : <>
      <Field label="Proposal title"><input className="input" value={title} onChange={e => setTitle(e.target.value)} /></Field>
      <Field label="Source scene"><select className="select" value={scene} onChange={e => setScene(e.target.value)}>{available.map(s => <option key={s.id} value={s.id}>{s.card.title} · {s.id}</option>)}</select></Field>
      {source && <><Field label="Working passage"><textarea className="input" rows={6} readOnly value={source.passage} onSelect={e => setSpan([e.currentTarget.selectionStart,e.currentTarget.selectionEnd])} /></Field>
        <p>{span[0] === span[1] ? 'Insert at character ' + span[0] : 'Replace characters ' + span[0] + '–' + span[1]}
          {' · '}<button className="link" onClick={() => setSpan([0,source.passage.length])}>Use whole passage</button></p>
        <Field label="Replacement text"><textarea className="input" rows={4} value={replacement} onChange={e => setReplacement(e.target.value)} /></Field>
        <Field label="Reason for this change"><input className="input" value={reason} onChange={e => setReason(e.target.value)} /></Field>
        <Field label="Review group"><input className="input" placeholder={source.title || scene} value={group} onChange={e => setGroup(e.target.value)} /></Field>
        <Button disabled={busy || replacement === selected || (!replacement.trim() && selected === source.passage)} onClick={add}>Add passage to proposal</Button></>}
      {groups.map((g,i) => <div key={g.title}><strong>{g.title}</strong> · {g.changes.length} passage edits {' '}
        <Button onClick={() => setGroups(old => old.filter((_,n) => i !== n))}>Remove group</Button></div>)}
      <Button variant="primary" disabled={busy || !groups.length || !title.trim()} onClick={save}>Save for review</Button>
    </>}
  </section>;
}
export function EditReview({ id }: { id?: string }) {
  const { go,refresh } = useApp();
  const [list,setList] = useState<ReturnType<typeof listEdits>>([]), [proposal,setProposal] = useState<Proposal | null>(null);
  const [error,setError] = useState(''), [busy,setBusy] = useState(false), [reason,setReason] = useState<Record<string,string>>({});
  useEffect(() => {
    let live = true;
    if (id) get<Proposal>('/edits/' + id).then(p => { if (live) setProposal(p); }, e => { if (live) setError(e.message); });
    else get<ReturnType<typeof listEdits>>('/edits').then(items => { if (live) setList(items); }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [id]);
  async function decide(gid: string, state: string) {
    setBusy(true); setError('');
    try { setProposal(await post<Proposal>('/edits/' + id + '/groups/' + gid, { state,reason: reason[gid] ?? '' })); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="page"><div className="page-inner stack lg"><h1>Edit review</h1>{error && <p role="alert">{error}</p>}
    {id ? <><Button onClick={() => go('edits')}>All proposals</Button>{proposal && <>
      <h2>{proposal.title}</h2><p>{proposal.origin} · {new Date(proposal.at).toLocaleString()} · {proposal.validation}</p>
      {Object.entries(proposal.receipts).length > 0 && <details><summary>Source and model receipt</summary><dl>{Object.entries(proposal.receipts).map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v ?? 'Unknown'}</dd></div>)}</dl></details>}
      {proposal.groups.map(g => <section key={g.id} className="card stack" aria-label={g.title}><h3>{g.title}</h3>
        {g.changes.map((c,i) => <div key={i} className="stack"><strong>{c.scene} · characters {c.start}–{c.end}</strong>
          <details><summary>Source revision</summary><p className="mono" style={{ overflowWrap: 'anywhere' }}>{c.file} · {c.revision}</p></details>
          <SavedSource citation={{ kind: 'scene',key: c.scene,file: c.file,revision: c.revision,storage: 'draft',start: c.start,end: c.end }} />
          {c.audit && <details><summary>Direction and sources</summary><p>Viewpoint · {c.audit.pov} · {c.audit.tense} tense</p>
            <p>Cast · {c.audit.cast.join(', ')}</p><p>{c.audit.resultWords} words in the resulting scene{c.audit.sceneLimit && ' · Limit ' + c.audit.sceneLimit}
              {c.audit.requestedWords !== null && ' · Requested passage ' + c.audit.requestedWords + ' words'}</p>
            <Button onClick={() => go('activity',c.audit!.run)}>Call {c.audit.call} · {c.audit.model}</Button>
            {c.audit.sources.map((s,j) => <SavedSource key={j} citation={s} label={'Read context ' + (j+1)} />)}</details>}
          <div><b>Original · {c.removedWords} words</b><p style={{ whiteSpace: 'pre-wrap' }}>{c.original || 'Insertion point'}</p></div>
          <div><b>Proposed · {c.addedWords} words</b><p style={{ whiteSpace: 'pre-wrap' }}>{c.replacement || 'Remove selected text'}</p></div>{c.reason && <p>{c.reason}</p>}</div>)}
        {g.dependencies.length > 0 && <details><summary>Related scenes</summary><ul>{g.dependencies.map(d => <li key={d.scene+d.reason}>{d.scene} · {d.reason}</li>)}</ul></details>}
        {g.decision ? <p role="status">{g.decision.state === 'accepted' ? 'Accepted' : 'Rejected'} · {new Date(g.decision.at).toLocaleString()} {g.decision.reason}</p> :
          <><Field label="Decision note"><input className="input" value={reason[g.id] ?? ''} onChange={e => setReason({ ...reason,[g.id]: e.target.value })} /></Field>
            <div className="btn-row"><Button variant="primary" disabled={busy} onClick={() => decide(g.id,'accepted')}>Accept group</Button>
              <Button disabled={busy} onClick={() => decide(g.id,'rejected')}>Reject group</Button></div></>}
      </section>)}</>}</> : <>
      {list.length > 0 && <section className="stack"><h2>Saved proposals</h2>{list.map(p => <div key={p.id}><Button onClick={() => go('edits',p.id)}>{p.title}</Button> · {p.pending} of {p.total} groups pending</div>)}</section>}
      <Composer /></>}
  </div></div>;
}
