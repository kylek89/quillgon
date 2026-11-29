import { useEffect, useState } from 'react';
import type { EncounterCoverage, EncounterPlan, EncounterProposal, EncounterSettings, encounterDraft } from '@quillgon/core';
import type { ApprovedRevision } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import type { Snapshot } from '../lib/types';

const defaults: EncounterSettings = { enabled: false, interval: 2, explicitness: '', boundaries: '' };
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
type Draft = ReturnType<typeof encounterDraft>;

export function EncounterPanel({ project }: { project: Snapshot }) {
  const [open, setOpen] = useState(false);
  if (project.book.kind !== 'novel') return null;
  return <section className="card stack">
    <div><Button aria-expanded={open} onClick={() => setOpen(!open)}>Erotic scene planner</Button></div>
    {open && <EncounterWorkspace key={project.dir} project={project} />}
  </section>;
}

export function EncounterSettingsForm({project, onSaved}: {project: Snapshot; onSaved: () => Promise<void>}) {
  const saved = project.book.encounter_planner ?? defaults;
  const [settings, setSettings] = useState(saved);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  return (
    <fieldset className="stack" disabled={busy}>
      <legend>Encounter pacing</legend>
      <label><input type="checkbox" checked={settings.enabled} onChange={e => setSettings({ ...settings, enabled: e.target.checked })} /> Enable for this adult novel</label>
      {settings.enabled && <>
        <p className="muted">Forecast one sex scene every {settings.interval || 2} chapters. Erotic tension can build in other chapters.</p>
        <Field label="Chapters per encounter"><input className="input" type="number" min={1} max={50} value={settings.interval} onChange={e => setSettings({ ...settings, interval: Number(e.target.value) })} /></Field>
        <Field label="Level of detail"><input className="input" maxLength={400} value={settings.explicitness} onChange={e => setSettings({ ...settings, explicitness: e.target.value })} /></Field>
        <Field label="Author boundaries"><textarea className="textarea" maxLength={2000} value={settings.boundaries} onChange={e => setSettings({ ...settings, boundaries: e.target.value })} /></Field>
      </>}
      <div><Button disabled={!Number.isInteger(settings.interval) || settings.interval < 1 || settings.interval > 50} onClick={async () => {
        setBusy(true); setError('');
        try { await put('/encounters/settings', settings); await onSaved(); }
        catch (e) { setError(message(e)); } finally { setBusy(false); }
      }}>Save planner settings</Button></div>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}

function EncounterWorkspace({ project }: { project: Snapshot }) {
  const { refresh, job: run } = useApp();
  const enabled = !!project.book.encounter_planner?.enabled;
  const [coverage, setCoverage] = useState<EncounterCoverage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const chapters = project.structure.acts.flatMap(a => a.chapters);
  const [chapter, setChapter] = useState(chapters[0]?.id ?? '');
  const [kind, setKind] = useState<'tension'|'sex'>('sex');
  const [direction, setDirection] = useState('');
  const [goals, setGoals] = useState<EncounterPlan['goals']>([]);
  const [proposal, setProposal] = useState<EncounterProposal | null>(null);
  const [choice, setChoice] = useState(0);
  const [reason, setReason] = useState('');
  const [scene, setScene] = useState('');
  const selected = coverage?.cards.find(c => c.id === scene);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    get<EncounterCoverage>('/encounters').then(result => { if (current) setCoverage(result); },
      e => { if (current) setError(message(e)); });
    return () => { current = false; };
  }, [enabled, revision, project]);
  useEffect(() => {
    let current = true;
    setProposal(null);
    setReason('');
    if (enabled && chapter) get<{ proposal: EncounterProposal | null }>('/encounters/chapters/' + chapter)
      .then(({ proposal: saved }) => { if (current) { setProposal(saved); setChoice(saved?.options.recommended ?? 0); } },
        e => { if (current) setError(message(e)); });
    return () => { current = false; };
  }, [enabled, chapter]);

  async function act(work: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function saved(note: string) {
    await refresh();
    setRevision(n => n + 1);
    setNotice(note);
  }
  return <div className="stack lg">
    <EncounterSettingsForm project={project} onSaved={() => saved('Planner settings saved.')} />
    {error && <p role="alert">{error}</p>}
    <p role="status">{busy ? 'Working…' : notice}</p>
    {enabled && <>
      <section><h3>Working outline coverage</h3>
        {!!coverage?.forecasts.length && <ul>{coverage.forecasts.map(f => <li key={f.chapter}>
          {chapters.find(c => c.id === f.chapter)?.title} · {f.kind === 'sex' ? 'Sex scene' : 'Erotic tension'} forecast
          {f.scene && <> · <button className="text-btn" onClick={() => { setScene(f.scene!); setChapter(f.chapter); setKind(f.kind === 'tension' ? 'tension' : 'sex'); }}>{coverage.cards.find(c => c.id === f.scene)?.title ?? f.scene}</button></>}
        </li>)}</ul>}
        {coverage && <p>Designated sex scenes by chapter range</p>}
        {coverage && <ul>{coverage.windows.map(w => <li key={w.first}>Chapter {w.start}{w.end !== w.start ? '–' + w.end : ''} · {w.scenes.length ? w.scenes.map(id => coverage.cards.find(c => c.id === id)?.title || id).join(', ') : 'Uncovered'}</li>)}</ul>}
        {!chapters.length && <p>Add a chapter in Build to start planning.</p>}
        {!!coverage?.unplaced.length && <p>Unplaced scenes · {coverage.unplaced.map(id => coverage.cards.find(c => c.id === id)?.title || id).join(', ')}</p>}
      </section>
      {coverage && <ApprovedCoverage coverage={coverage} />}
      {!!chapters.length && <fieldset className="stack" disabled={busy}>
        <legend>Plan an encounter</legend>
        <Field label="Chapter"><select className="select" value={chapter} onChange={e => setChapter(e.target.value)}>
          {chapters.map((c, i) => <option key={c.id} value={c.id}>{i + 1}. {c.title || c.id}</option>)}
        </select></Field>
        <KindField value={kind} change={setKind} />
        <Field label="Scene direction"><textarea className="textarea" maxLength={2000} value={direction} onChange={e => setDirection(e.target.value)} /></Field>
        <GoalFields cast={project.characters.map(c => ({ id: c.id, name: c.bio.name }))} goals={goals} change={setGoals} />
        <div><Button disabled={!goals.length || goals.some(g => !g.goal.trim())} onClick={() => act(async () => {
          const result = await run<EncounterProposal>('/encounters/propose', { chapter, kind, direction, goals }, 'Plan encounters');
          setProposal(result); setChoice(result.options.recommended); setReason('');
        })}>Compare two encounters</Button></div>
        {proposal && proposal.request.chapter === chapter && <>
          <p>{proposal.options.recommendation}</p>
          {proposal.options.alternatives.map((o, i) => <article className="card stack" key={o.title + i}>
            <label><input type="radio" name="encounter-choice" checked={choice === i} onChange={() => setChoice(i)} /> {o.title}{proposal.options.recommended === i && ' · Recommended'}</label>
            <p>{o.purpose}</p><p>Goal · {o.goal}</p><p>Turn · {o.turn}</p><p>Outcome · {o.outcome}</p>
            <ol>{o.beats.map((beat, index) => <li key={index}>{beat}</li>)}</ol><p>{o.tradeoff}</p>
          </article>)}
          <Field label="Why this encounter?"><textarea className="textarea" maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
          <div><Button variant="primary" disabled={!reason.trim()} onClick={() => act(async () => {
            const result = await post<{ id: string }>('/encounters/adopt', { chapter, proposal: proposal.id, choice, reason });
            setProposal(null); setReason(''); setScene(result.id); await saved('Encounter added to this chapter.');
          })}>Add chosen scene</Button></div>
        </>}
      </fieldset>}
      {!!coverage?.cards.length && <section className="stack">
        <Field label="Review an existing scene"><select className="select" value={scene} onChange={e => setScene(e.target.value)}>
          <option value="">Choose a scene</option>
          {coverage.cards.map(c => <option key={c.id} value={c.id}>{c.id} · {c.title || 'Untitled'}{coverage.unplaced.includes(c.id) && ' · Unplaced'}</option>)}
        </select></Field>
        {selected && <ScenePlan key={selected.id + selected.base} forecast={coverage.forecasts.find(f => f.scene === selected.id)?.kind === 'tension' ? 'tension' : 'sex'} card={selected} project={project} onSave={saved} />}
      </section>}
    </>}
  </div>;
}

function ApprovedCoverage({ coverage }: { coverage: EncounterCoverage }) {
  const [revision, setRevision] = useState('');
  const [passage, setPassage] = useState<ApprovedRevision | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setPassage(null); setError('');
    if (revision) get<ApprovedRevision>('/edition/revisions/' + revision).then(
      r => { if (current) setPassage(r); }, e => { if (current) setError(message(e)); });
    return () => { current = false; };
  }, [revision]);
  return <section className="stack"><h3>Approved manuscript coverage</h3>
    {coverage.approvedWindows.length ? <ul>{coverage.approvedWindows.map(w => <li key={w.first}>
      Chapter {w.start}{w.end !== w.start ? '–' + w.end : ''} · {w.scenes.length ? w.scenes.map(id => {
        const receipt = coverage.approved[id];
        return <Button key={id} onClick={() => setRevision(receipt.revision)}>{receipt.title || id}</Button>;
      }) : 'Uncovered'}
    </li>)}</ul> : <p>Approve a scene revision to see its chapter coverage.</p>}
    {error && <p role="alert">{error}</p>}
    {passage && <article className="card stack"><h4>{passage.card.title}</h4>
      <p>Approved in chapter {passage.chapterNumber} · {passage.chapterTitle}</p>
      <p>{passage.card.encounter?.purpose}</p><div className="prose" style={{ whiteSpace: 'pre-wrap' }}>{passage.passage}</div>
      <Button onClick={() => setRevision('')}>Close approved passage</Button>
    </article>}
  </section>;
}

function KindField({value,change}: {value:'tension'|'sex'; change:(value:'tension'|'sex') => void}) {
  return <Field label="Encounter type"><select className="select" value={value} onChange={e => change(e.target.value as 'tension'|'sex')}>
    <option value="tension">Erotic tension</option><option value="sex">Sex scene</option>
  </select></Field>;
}

type Goals = EncounterPlan['goals'];
function GoalFields({ cast, goals, change }: { cast: { id: string; name: string }[]; goals: Goals; change: (goals: Goals) => void }) {
  return <fieldset className="stack"><legend>Participants and goals</legend>
    {cast.map(c => {
      const goal = goals.find(g => g.character === c.id);
      return <div className="stack" key={c.id}><label><input type="checkbox" checked={!!goal} onChange={e => change(e.target.checked
        ? [...goals, { character: c.id, goal: '' }] : goals.filter(g => g.character !== c.id))} /> {c.name}</label>
        {goal && <Field label={c.name + '’s goal'}><input className="input" maxLength={500} value={goal.goal}
          onChange={e => change(goals.map(g => g.character === c.id ? { ...g, goal: e.target.value } : g))} /></Field>}
      </div>;
    })}
  </fieldset>;
}

function ScenePlan({ card, forecast, project, onSave }: { forecast:'tension'|'sex'; card: EncounterCoverage['cards'][number]; project: Snapshot; onSave: (notice: string) => Promise<void> }) {
  const { go } = useApp();
  const [plan, setPlan] = useState<EncounterPlan>(card.plan ?? { kind:forecast, purpose: '', goals: [], reason: '' });
  const [draft, setDraft] = useState<Draft>(null);
  const [observation, setObservation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function act(work: () => Promise<void>) {
    setError(''); setNotice(''); setBusy(true);
    try { await work(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const url = '/encounters/scenes/' + card.id;
  async function save(next: EncounterPlan | null) {
    await put(url, { base: card.base, plan: next }); await onSave('Scene plan saved.');
  }
  return <fieldset className="stack" disabled={busy}><legend>{card.title || card.id}</legend>
    <KindField value={plan.kind ?? 'sex'} change={kind => setPlan({...plan,kind})} />
    <Field label="Intended relationship or plot change"><textarea className="textarea" value={plan.purpose} maxLength={2000} onChange={e => setPlan({ ...plan, purpose: e.target.value })} /></Field>
    <GoalFields cast={project.characters.filter(c => [card.pov, ...card.characters].includes(c.id)).map(c => ({ id: c.id, name: c.bio.name }))}
      goals={plan.goals} change={goals => setPlan({ ...plan, goals })} />
    <Field label="Reason for designation"><input className="input" value={plan.reason} maxLength={2000} onChange={e => setPlan({ ...plan, reason: e.target.value })} /></Field>
    <div className="btn-row"><Button disabled={!plan.purpose.trim() || plan.goals.some(g => !g.goal.trim())} onClick={() => act(() => save(plan))}>Save encounter designation</Button>
      {card.plan && <Button onClick={() => act(() => save(null))}>Remove designation</Button>}
      <Button onClick={() => go('scene', card.id)}>Open scene</Button>
      {card.plan && <Button onClick={() => act(async () => {
        const { draft: result } = await get<{ draft: Draft }>(url + '/review');
        setDraft(result); setObservation(result?.observation || '');
        if (!result) setNotice('Write a draft to compare it with the plan.');
      })}>Compare draft with plan</Button>}
    </div>
    {draft && <div className="stack"><h4>Draft comparison</h4><p>{draft.plan.purpose}</p><div className="prose" style={{ whiteSpace: 'pre-wrap' }}>{draft.passage}</div>
      <Field label="What changed between the participants?"><textarea className="textarea" maxLength={2000} value={observation} onChange={e => setObservation(e.target.value)} /></Field>
      {draft.observation && !draft.current && <p>This observation belongs to an earlier draft or plan.</p>}
      {draft.approval && <div><Button onClick={() => act(async () => {
        await post('/edition/scenes/' + card.id + '/approve', { revision: draft.approval });
        await onSave('This exact passage is in the approved manuscript.');
      })}>Approve this passage</Button></div>}
      <div><Button disabled={!observation.trim()} onClick={() => act(async () => {
        await put(url + '/review', { basis: draft.basis, observation }); setDraft({ ...draft, current: true, observation }); setNotice('Draft review saved.');
      })}>Save draft review</Button></div>
    </div>}
    {error && <p role="alert">{error}</p>}<span role="status">{notice}</span>
  </fieldset>;
}
