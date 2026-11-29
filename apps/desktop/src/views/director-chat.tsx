import { useCallback, useEffect, useRef, useState } from 'react';
import type { chatPins, DirectorDraft, directorDraft, directorTurns, editSource, planningChoices, SourceText } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { SavedSource } from '../components/saved-source';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { TaskModel } from './task-model';
import { ContextInspector } from './context-inspector';
import { useDirectorWorkspace } from './director-workspace';
import { NotebookPen, X } from 'lucide-react';

type Turn = ReturnType<typeof directorTurns>[number];
type Choice = ReturnType<typeof planningChoices>[number];
type Target = DirectorDraft['targets'][number];
type Topic = { kind: SourceText['kind'];key: string;title: string };
type Room = ReturnType<typeof directorDraft> & { turns: Turn[];choices: Choice[];pins: ReturnType<typeof chatPins>;topics: Topic[];
  decisions: Record<string,{ state: string;reason: string } | null> };
const makeTarget = (scene: string): Target => ({ scene,direction: '',words: null,sceneLimit: null });
function TargetEditor({ value,update,remove }: { value: Target;update: (t: Target) => void;remove: () => void }) {
  const [source,setSource] = useState<ReturnType<typeof editSource> | null>(null),[error,setError] = useState('');
  useEffect(() => { let active = true;
    get<ReturnType<typeof editSource>>('/edits/source/' + value.scene).then(s => { if (active) setSource(s); },e => { if (active) setError(e.message); });
    return () => { active = false; };
  },[value.scene]);
  return <fieldset className="card stack"><legend>{source?.title || value.scene} · {value.scene}</legend>{error && <p role="alert">{error}</p>}
    {source && <><Field label="Passage or cursor"><textarea rows={4} className="textarea" readOnly value={source.passage} onSelect={e =>
      update({ ...value,revision: source.revision,start: e.currentTarget.selectionStart,end: e.currentTarget.selectionEnd })} /></Field>
      <p>{value.start === undefined ? 'Whole scene · continuation uses the end' : 'Selected characters ' + value.start + '–' + value.end}
        {' · '}<button className="link" onClick={() => update({ ...value,start: undefined,end: undefined,revision: source.revision })}>Use whole scene</button></p></>}
    <Field label="Direction for this scene"><input className="input" value={value.direction} onChange={e => update({ ...value,direction: e.target.value })} /></Field>
    <div className="row wrap"><Field label="Exact passage words"><input className="input" type="number" min={0} value={value.words ?? ''} onChange={e => update({ ...value,words: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
      <Field label="Maximum scene words"><input className="input" type="number" min={1} value={value.sceneLimit ?? ''} onChange={e => update({ ...value,sceneLimit: e.target.value ? Number(e.target.value) : null })} /></Field></div>
    <div><Button onClick={remove}>Remove target</Button></div>
  </fieldset>;
}
function Comparison({ turn,index,existing,refresh }: { turn: Turn;index: number;existing?: Choice;refresh: () => Promise<void> }) {
  const { project } = useApp(), reply = turn.replies[index], prior = existing?.current;
  const [indices,setIndices] = useState<number[]>(prior?.indices ?? []), [reason,setReason] = useState(prior?.reason ?? '');
  const [scene,setScene] = useState(prior?.scene ?? reply.scene ?? ''),[share,setShare] = useState(prior?.share ?? false);
  const [error,setError] = useState(''),[busy,setBusy] = useState(false);
  async function save(active: boolean) {
    setBusy(true); setError('');
    try { await post('/director/turns/' + turn.request.id + '/choice/' + index,{ basis: existing?.basis ?? null,indices,reason,scene: scene || null,share,active }); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset className="stack" disabled={busy}><legend>Planning options</legend>{reply.options.map((o,i) => <label key={i}>
    <input type="checkbox" checked={indices.includes(i)} onChange={e => setIndices(x => e.target.checked ? [...x,i] : x.filter(v => v !== i))} /> <strong>{o.label}</strong> · {o.approach} {o.tradeoff}</label>)}
    <Field label="Your reason"><textarea className="textarea" value={reason} onChange={e => setReason(e.target.value)} /></Field>
    <Field label="Linked scene"><select className="select" value={scene} onChange={e => setScene(e.target.value)}><option value="">No scene</option>{project?.scenes.map(s => <option key={s.id} value={s.id}>{s.card.title} · {s.id}</option>)}</select></Field>
    <label><input type="checkbox" checked={share} onChange={e => setShare(e.target.checked)} /> Share this choice and reason with the scene writer</label>
    <div className="btn-row"><Button disabled={!indices.length || !reason.trim() || (share && !scene)} onClick={() => save(true)}>{prior && !prior.active ? 'Restore choice' : 'Save choice'}</Button>
      {prior?.active && <Button onClick={() => save(false)}>Retract choice</Button>}</div>
    {existing && <details><summary>Choice history · {existing.history.length}</summary>{existing.history.map((v,i) => <p key={i}>{v.active ? 'Selected' : 'Retracted'} · {v.options.map(o => o.label).join(' + ')} · {v.reason}</p>)}</details>}
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}
export function DirectorChat({ at }: { at?: string }) {
  const { project,go,job,directorOpen,setDirectorOpen,route,toast } = useApp();
  const workspace = useDirectorWorkspace();
  const [modelPending, setModelPending] = useState(false);
  const log = useRef<HTMLElement>(null);
  const localKey = 'quillgon-director:' + (project?.book.book_id ?? project?.dir);
  const [room,setRoom] = useState<Room | null>(null),[draft,setDraft] = useState<DirectorDraft | null>(null);
  const [scene,setScene] = useState(''),[error,setError] = useState(''),[busy,setBusy] = useState(false);
  const messageBox = useRef<HTMLTextAreaElement>(null), basis = useRef(''), pending = useRef<DirectorDraft | null>(null);
  const queue = useRef(Promise.resolve()), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftRef = useRef(draft); draftRef.current = draft;
  const [questionDiscussion, setQuestionDiscussion] = useState(false);
  useEffect(() => {
    const discuss = () => {
      setQuestionDiscussion(true);
      requestAnimationFrame(() => messageBox.current?.focus({preventScroll:true}));
    };
    window.addEventListener('quillgon:discuss-intent',discuss);
    return () => window.removeEventListener('quillgon:discuss-intent',discuss);
  },[]);
  useEffect(() => setQuestionDiscussion(false),[route.view,route.id]);
  const bookId = project?.book.book_id;
  const flush = useCallback(() => {
    const next = pending.current; if (!next) return; pending.current = null;
    queue.current = queue.current.then(async () => {
      const result = await put<ReturnType<typeof directorDraft>>('/director/draft',{ book: bookId,draft: next,basis: basis.current },{ keepalive: true });
      basis.current = result.basis;
    }).catch(e => setError(e.message));
  },[bookId]);
  useEffect(() => {
    let active = true;
    get<Room>('/director').then(r => {
      if (!active) return;
      setRoom(r); basis.current = r.basis;
      let initial = r.draft;
      try { const cached = localStorage.getItem(localKey); if (cached) { const local = JSON.parse(cached); if (local.base === r.basis) initial = local.draft; } } catch { /* Use the book copy. */ }
      if (at?.startsWith('scene--')) {
        const [id,from,to,revision] = at.slice(7).split(':');
        const target = { ...(initial.targets.find(t => t.scene === id) ?? makeTarget(id)),...(revision ? { start: Number(from),end: Number(to),revision } : {}) };
        initial = { ...initial,targets: [...initial.targets.filter(t => t.scene !== id),target] };
      }
      if (at && !at.startsWith('scene--')) initial = { ...initial,viewTurn: at };
      setDraft(initial);
      requestAnimationFrame(() => {
        if (location.hash.startsWith('#/director') && initial.focus === 'message') { messageBox.current?.focus(); messageBox.current?.setSelectionRange(initial.cursor,initial.cursor); }
        if (at && initial.viewTurn) document.getElementById('turn-' + initial.viewTurn)?.scrollIntoView({ block: 'nearest' });
        else if (log.current) log.current.scrollTop = log.current.scrollHeight;
      });
    },e => { if (active) setError(e.message); });
    return () => { active = false; clearTimeout(timer.current); flush(); };
  },[at,localKey,flush]);
  function update(next: DirectorDraft) {
    draftRef.current = next; setDraft(next); pending.current = next;
    try { localStorage.setItem(localKey,JSON.stringify({ base: basis.current,draft: next })); } catch { /* The book copy remains available. */ }
    clearTimeout(timer.current); timer.current = setTimeout(flush,220);
  }
  async function reload() { setRoom(await get<Room>('/director')); }
  async function send(brainstorm = false) {
    if (!draft || busy || modelPending) return; setBusy(true); setError('');
    try {
      const page = workspace.read()?.page;
      const sent = brainstorm ? { ...draft, mode:'compare' as const, options:3, targets:[], context:undefined, topic:null,
        message:'Brainstorm three fresh alternatives to the displayed choices for this question: '+page?.question }
        : questionDiscussion && page?.question ? { ...draft, mode:'discuss' as const, targets:[], context:undefined, topic:null } : draft;
      const result = await job<Turn>('/director/turns',{ ...sent,book:bookId,workspace:page,id: crypto.randomUUID() },'Director Chat');
      await reload();
      if (!brainstorm && draftRef.current?.message === sent.message) update({ ...draftRef.current,message: '',cursor: 0,viewTurn: result.request.id });
      requestAnimationFrame(() => document.getElementById('turn-'+result.request.id)?.scrollIntoView({block:'nearest'}));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const close = () => {setDirectorOpen(false);requestAnimationFrame(()=>document.getElementById('director-toggle')?.focus());};
  const {summary} = workspace;
  return <aside id="director-pane" className="director-pane" aria-label="Director Chat" hidden={!directorOpen} onKeyDown={e=>{if(e.key==='Escape' && !e.defaultPrevented){e.stopPropagation();close();}}}>
    <header className="director-head"><NotebookPen size={17}/><h2>Director Chat</h2><Button iconOnly icon={<X/>} aria-label="Close Director pane" onClick={close}/></header>
    <div className="director-context"><strong>{summary.title}</strong>{summary.focus && <span title={summary.focus}>{summary.focus}</span>}</div>
    {error && <p className="director-error" role="alert">{error}</p>}
    {room && draft && <><section className="director-log stack" ref={log} aria-label="Saved conversation">{room.turns.map(turn => <article className="stack" key={turn.request.id} id={'turn-' + turn.request.id}>
      <h3>{turn.request.message}</h3>{turn.replies.map((r,i) => <div key={i} className="stack"><p>{r.answer}</p>
        <Button onClick={() => { update({ ...draft,viewTurn: turn.request.id }); go('activity',turn.run); }}>Call {r.call} · {r.model}</Button>
        {r.citations.map((c,j) => <SavedSource key={j} citation={c} label={'Read source ' + (j+1)} />)}
        {r.options.length > 0 && (turn.request.workspace?.question
          ? <ol className="director-answers">{r.options.map((option,n) => <li key={n}>
            <strong>{option.label}</strong><p>{option.approach}</p>
            {option.tradeoff && <p className="muted">{option.tradeoff}</p>}
            {route.view==='build' && summary.question===turn.request.workspace?.question &&
              <Button size="sm" onClick={() => {
                window.dispatchEvent(new CustomEvent('quillgon:use-intent-answer',{detail:{question:turn.request.workspace!.question,text:option.approach}}));
                if (!window.matchMedia('(min-width: 1100px)').matches) setDirectorOpen(false);
                toast({kind:'success',message:'Answer added to the interview'});
              }}>Use answer {n+1}</Button>}
          </li>)}</ol>
          : <Comparison turn={turn} index={i} existing={room.choices.find(c => c.current.turn === turn.request.id && c.current.reply === i)} refresh={reload} />)}</div>)}
      {turn.issues.map((issue,i) => <p key={i}>{issue}</p>)}
      {turn.discoveries?.map((d,i) => {
        const decision = room.decisions[turn.request.id + '/' + i];
        const decide = async (state: 'accepted'|'rejected') => { setBusy(true); setError('');
          try { await post('/director/turns/' + turn.request.id + '/discoveries/' + i,{ state }); await reload(); }
          catch (e) { setError((e as Error).message); } finally { setBusy(false); }
        };
        return <section className="stack" aria-label={d.title} key={i}><h4>{d.title}</h4><p>{d.kind} · {d.description}</p>
          <SavedSource citation={d.citation} label="Read supporting words" />
          {decision ? <p role="status">{decision.state === 'accepted' ? 'Added to the book' : 'Declined'}</p> : <div className="btn-row">
            <Button disabled={busy} onClick={() => decide('accepted')}>Add to book</Button><Button disabled={busy} onClick={() => decide('rejected')}>Decline</Button></div>}</section>;
      })}
      {turn.proposal && <Button onClick={() => { update({ ...draft,viewTurn: turn.request.id }); go('edits',turn.proposal!); }}>Review proposed changes</Button>}
    </article>)}</section><section className="director-composer stack" aria-label="Director composer">
      <div className="director-actions">
        {summary.next && <Button size="sm" onClick={workspace.advance} aria-label={'Next step · '+summary.next}>{summary.next}</Button>}
        {summary.generate && <Button size="sm" onClick={workspace.generate} aria-label={'Planning action · '+summary.generate}>{summary.generate}</Button>}
        {summary.question && <Button size="sm" disabled={busy || modelPending} onClick={()=>send(true)}>Brainstorm answers</Button>}
      </div>
      <details className="director-tools" open={at?.startsWith('scene--') || undefined}><summary>Direction, sources and targets</summary><div className="stack">
      <ContextInspector topics={room.topics} active={draft.context} onUse={context => update({ ...draft,context })} />
      <Field label="Direction"><select className="select" value={questionDiscussion && summary.question ? 'discuss' : draft.mode} onChange={e => { setQuestionDiscussion(false); update({ ...draft,mode: e.target.value as DirectorDraft['mode'] }); }}>
        <option value="discuss">Discuss</option><option value="compare">Compare planning options</option><option value="discover">Propose dossiers, rules and story discoveries</option><option value="revise">Revise selected passages</option><option value="continue">Continue at the cursor</option></select></Field>
      {draft.mode === 'compare' && <Field label="Number of options"><input className="input" type="number" min={1} max={8} value={draft.options} onChange={e => update({ ...draft,options: Number(e.target.value) })} /></Field>}
      <Field label="Book topic"><select className="select" value={draft.topic ? draft.topic.kind + '/' + draft.topic.key : ''} onChange={e => {
        const topic = room.topics.find(t => t.kind + '/' + t.key === e.target.value); update({ ...draft,topic: topic ? { kind: topic.kind,key: topic.key } : null });
      }}><option value="">Book intent or selected passages</option>{room.topics.map(t => <option key={t.kind+t.key} value={t.kind+'/'+t.key}>{t.kind} · {t.title} · {t.key}</option>)}</select></Field>
      <Field label="Target scene"><select className="select" value={scene} onChange={e => setScene(e.target.value)}><option value="">Choose a scene</option>
        {project?.scenes.filter(s => s.words && !draft.targets.some(t => t.scene === s.id)).map(s => <option key={s.id} value={s.id}>{s.card.title} · {s.id}</option>)}</select></Field>
      <div><Button disabled={!scene} onClick={() => { update({ ...draft,targets: [...draft.targets,makeTarget(scene)] }); setScene(''); }}>Add scene target</Button></div>
      {draft.targets.map((t,i) => <TargetEditor key={t.scene} value={t} update={v => update({ ...draft,targets: draft.targets.map((s,n) => n===i ? v : s) })}
        remove={() => update({ ...draft,targets: draft.targets.filter((_,n) => n!==i) })} />)}
      {room.pins.pins.map((p,i) => <div key={i}><SavedSource citation={p} label={'Pinned source ' + (i+1)} /><Button onClick={async () => {
        try { await put('/sources/pins/book-director',{ basis: room.pins.basis,pins: room.pins.pins.filter((_,j) => i !== j) }); await reload(); } catch (e) { setError((e as Error).message); }
      }}>Unpin source</Button></div>)}
      </div></details>
      <Field label="Message to the Director"><textarea ref={messageBox} className="textarea" rows={2} maxLength={5000} value={draft.message}
        onChange={e => update({ ...draft,message: e.target.value,focus: 'message',cursor: e.target.selectionStart })}
        onSelect={e => { if (draft.focus !== 'message' || draft.cursor !== e.currentTarget.selectionStart) update({ ...draft,focus: 'message',cursor: e.currentTarget.selectionStart }); }} /></Field>
      <div className="director-send-actions"><Button variant="primary" disabled={busy || modelPending || !draft.message.trim() || (!(questionDiscussion && summary.question) && ['revise','continue'].includes(draft.mode) && !draft.targets.length)} onClick={()=>send()}>{busy?'Thinking…':'Send direction'}</Button>
        {directorOpen && <TaskModel task="direct" busy={busy} setPending={setModelPending} />}</div>
    </section></>}
  </aside>;
}
