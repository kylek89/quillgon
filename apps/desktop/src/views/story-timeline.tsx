import { useEffect, useState } from 'react';
import type { ApprovedRevision, StoryLedger } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';

type Scene = StoryLedger['scenes'][number];
type Event = StoryLedger['events'][number];
type Person = { id: string; name: string };

function SceneTime({ scene, done }: { scene: Scene; done: () => void }) {
  const [start, setStart] = useState(scene.time?.start ?? '');
  const [end, setEnd] = useState(scene.time?.end ?? '');
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const dirty = start !== (scene.time?.start ?? '') || end !== (scene.time?.end ?? '');
  useUnsavedChanges(dirty, 'scene time');
  async function save() {
    setBusy(true); setMessage('');
    try {
      await put('/chronology/scenes/' + scene.id, { basis: scene.basis, time: start.trim() ? { start, end } : null });
      done();
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset className="card stack" disabled={busy}><legend>When this scene happens</legend>
    <Field label="Start in story time" hint="Use one clock for the book, such as Day 2 or 1926-03-14. Undated scenes keep their manuscript positions."><input className="input" value={start} onChange={e => setStart(e.target.value)} /></Field>
    <Field label="End in story time (optional)"><input className="input" value={end} onChange={e => setEnd(e.target.value)} /></Field>
    <div><Button disabled={!dirty || (!start.trim() && !!end.trim())} onClick={save}>Save scene time</Button></div>
    {message && <p role="alert">{message}</p>}
  </fieldset>;
}

function EventEditor({ event, scenes, people, done, cancel }: { event?: Event; scenes: Scene[]; people: Person[]; done: () => void; cancel: () => void }) {
  const [description, setDescription] = useState(event?.description ?? '');
  const [when, setWhen] = useState(event?.when ?? ''), [until, setUntil] = useState(event?.placement?.until ?? '');
  const [occurs, setOccurs] = useState(event?.placement?.occurs_in ?? '');
  const [reveal, setReveal] = useState(event?.placement?.disclosed_in ?? '');
  const [learned, setLearned] = useState<Record<string, string>>(event?.placement?.learned_in ?? {});
  const [source, setSource] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty, 'story event');
  const options = scenes.map(s => <option key={s.id} value={s.id}>{s.reading}. {s.title}</option>);
  async function save() {
    setBusy(true); setError('');
    try {
      await post('/chronology/events', { id: event?.id, basis: event?.basis, when, description,
        placement: { until, occurs_in: occurs || null, disclosed_in: reveal || null, learned_in: learned },
        ...(source ? { source: source === 'remove' ? null : source } : {}) });
      setDirty(false); done();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset className="card stack" disabled={busy} onChange={() => setDirty(true)}><legend>{event ? 'Edit story event' : 'New story event'}</legend>
    <Field label="What changed"><textarea className="textarea" value={description} onChange={e => setDescription(e.target.value)} /></Field>
    <Field label="Event start"><input className="input" value={when} onChange={e => setWhen(e.target.value)} /></Field>
    <Field label="Event end (optional)"><input className="input" value={until} onChange={e => setUntil(e.target.value)} /></Field>
    <Field label="Where it happens"><select className="select" value={occurs} onChange={e => setOccurs(e.target.value)}><option value="">Off page</option>{options}</select></Field>
    <Field label="First disclosed to the reader"><select className="select" value={reveal} onChange={e => setReveal(e.target.value)}><option value="">Undisclosed</option>{options}</select></Field>
    <details><summary>When each character learns it</summary><div className="stack">{people.map(person =>
      <Field key={person.id} label={person.name}><select className="select" value={learned[person.id] ?? ''} onChange={e => {
        const next = { ...learned }; if (e.target.value) next[person.id] = e.target.value; else delete next[person.id]; setLearned(next);
      }}><option value="">Unknown to this character</option>{options}</select></Field>)}</div></details>
    <Field label="Approved passage establishing this event"><select className="select" value={source} onChange={e => setSource(e.target.value)}>
      <option value="">{event?.placement?.evidence ? 'Keep the cited revision' : 'No passage cited'}</option>
      {event?.placement?.evidence && <option value="remove">Remove citation</option>}{options}</select></Field>
    {error && <p role="alert">{error}</p>}
    <div className="btn-row"><Button variant="primary" disabled={!description.trim() || !when.trim()} onClick={save}>Save event</Button><Button onClick={cancel}>Cancel</Button></div>
  </fieldset>;
}

export function StoryTimeline() {
  const { project, refresh } = useApp();
  const [scene, setScene] = useState(project?.scenes[0]?.id ?? '');
  const [person, setPerson] = useState(project?.characters[0]?.id ?? '');
  const [loaded, setLoaded] = useState<{ key: string; value: StoryLedger } | null>(null), [version, setVersion] = useState(0);
  const [edit, setEdit] = useState<string | null>(null), [filter, setFilter] = useState('all');
  const [source, setSource] = useState<ApprovedRevision | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const key = new URLSearchParams({ scene, person }).toString();
  const ledger = loaded?.key === key ? loaded.value : null;
  useEffect(() => {
    let active = true;
    setError('');
    get<StoryLedger>('/chronology?' + key).then(
      value => { if (active) setLoaded({ key, value }); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [key, version]);
  function saved(message: string) { setEdit(null); setVersion(n => n + 1); setNotice(message); void refresh(); }
  const people = project?.characters.map(c => ({ id: c.id, name: c.bio.name })) ?? [];
  const current = ledger?.scenes.find(s => s.id === scene);
  const events = ledger?.events.filter(e => filter === 'reader' ? e.disclosed : filter === 'person' ? e.known : true);
  return <div className="page"><div className="page-inner stack lg"><div className="page-head"><h1>Story timeline</h1></div>
    {error && <p role="alert">{error}</p>}<span role="status">{notice}</span>
    {ledger && <>
      <Field label="Through the end of scene"><select className="select" value={scene} onChange={e => { setScene(e.target.value); setSource(null); }}>
        {ledger.scenes.map(s => <option key={s.id} value={s.id}>{s.reading}. {s.title}</option>)}</select></Field>
      {current && <><p>Manuscript position {current.reading} · Story position {current.story}{current.effectiveTime && ' · ' + current.effectiveTime}</p>
        <SceneTime key={current.id + current.basis} scene={current} done={() => saved('Scene time saved.')} /></>}
      <section className="stack" aria-label="Story events"><div className="card-head"><h2 className="grow">Story events</h2><Button disabled={edit !== null} onClick={() => { setEdit('new'); setNotice(''); }}>Add story event</Button></div>
        <Field label="Show events"><select className="select" value={filter} onChange={e => { setFilter(e.target.value); setSource(null); }}>
          <option value="all">Author’s full timeline</option><option value="reader">Disclosed to the reader</option><option value="person">Known to a character</option></select></Field>
        {filter === 'person' && <Field label="Whose knowledge"><select className="select" value={person} onChange={e => { setPerson(e.target.value); setSource(null); }}>
          {people.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></Field>}
        {edit !== null && <EventEditor key={edit} event={ledger.events.find(e => e.id === edit)} scenes={ledger.scenes} people={people} done={() => saved('Story event saved.')} cancel={() => setEdit(null)} />}
        {!events?.length && <p>No events in this view.</p>}
        {events?.map(e => <article key={e.id} className="card stack"><div><strong>{e.when}{e.placement?.until && ' – ' + e.placement.until}</strong><p>{e.description}</p></div>
          {e.placement && <p>{e.placement.occurs_in ? 'On page' : 'Off page'} · {e.overlaps ? 'Overlaps this scene' : e.occurred === null ? 'Occurrence time unresolved' : e.occurred ? 'Has happened' : 'Still ahead in story time'} · {e.disclosed ? 'Disclosed to reader' : 'Undisclosed to reader'}</p>}
          <div className="btn-row">{filter === 'all' && <Button disabled={edit !== null} onClick={() => setEdit(e.id)}>Edit event</Button>}
            {e.placement?.evidence && (filter === 'all' || e.sourceDisclosed) && <Button onClick={() => get<ApprovedRevision>('/edition/revisions/' + e.placement!.evidence!.revision).then(setSource, (err: Error) => setError(err.message))}>Open cited passage</Button>}</div>
        </article>)}
        {source && <section className="card stack"><h3>{source.card.title}</h3><div style={{ whiteSpace: 'pre-wrap' }}>{source.passage}</div><Button onClick={() => setSource(null)}>Close passage</Button></section>}
      </section></>}
  </div></div>;
}
