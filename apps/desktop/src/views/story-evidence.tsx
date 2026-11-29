import { useEffect, useState } from 'react';
import type { ApprovedRevision, ClaimPerspective, ClaimView, StoryClaim } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { useApp } from '../lib/app';
import { get, post } from '../lib/api';
import { useUnsavedChanges } from '../lib/unsaved';

type Source = { id: string; title: string; revision: string };
type Option = { id: string; label: string };
const options = (items: Option[]) => items.map(item => <option key={item.id} value={item.id}>{item.label}</option>);

function ClaimEditor({ basis, prior, people, scenes, at, finish, cancel }: {
  basis: string; prior?: StoryClaim; people: Option[]; scenes: Option[]; at: string; finish: () => void; cancel: () => void;
}) {
  const [kind, setKind] = useState<StoryClaim['kind']>(prior?.kind ?? 'belief');
  const [holder, setHolder] = useState(prior?.holder ?? people[0]?.id ?? '');
  const [target, setTarget] = useState(prior?.target ?? people.find(p => p.id !== holder)?.id ?? '');
  const [subject, setSubject] = useState(prior?.subject ?? ''), [predicate, setPredicate] = useState(prior?.predicate ?? '');
  const [value, setValue] = useState(''), [certainty, setCertainty] = useState<StoryClaim['certainty']>(prior?.certainty ?? 'believed');
  const [effective, setEffective] = useState(at), [disclosed, setDisclosed] = useState(at);
  const [sources, setSources] = useState<Source[]>([]), [revision, setRevision] = useState('');
  const [passage, setPassage] = useState<ApprovedRevision | null>(null), [quote, setQuote] = useState(''), [start, setStart] = useState<number>();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useUnsavedChanges(Boolean(value || quote || (!prior && (subject || predicate))), 'story evidence');
  useEffect(() => {
    let live = true;
    get<Source[]>('/claims/sources').then(list => { if (live) { setSources(list); setRevision((list.find(s => s.id === at) ?? list[0])?.revision ?? ''); } },
      e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [at]);
  useEffect(() => {
    let live = true; setPassage(null); setQuote(''); setStart(undefined);
    if (revision) get<ApprovedRevision>('/edition/revisions/' + revision).then(record => { if (live) setPassage(record); }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [revision]);
  async function save() {
    if (!passage) return;
    setError(''); setBusy(true);
    try {
      await post('/claims', { basis, kind, subject: kind === 'relationship' ? holder : subject, predicate, value, certainty,
        holder: kind === 'fact' ? null : holder, target: kind === 'relationship' ? target : null,
        effective: effective || null, disclosed: disclosed || null, supersedes: prior?.id ?? null,
        evidence: { scene: passage.scene, revision, quote, start } });
      finish();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset className="card stack" disabled={busy}><legend>{prior ? 'Replace this entry' : 'New story evidence'}</legend>
    <Field label="Entry type"><select className="select" value={kind} disabled={!!prior} onChange={e => {
      const next = e.target.value as typeof kind; setKind(next); setCertainty(next === 'belief' ? 'believed' : 'known');
    }}><option value="fact">Book fact</option><option value="belief">Character belief</option><option value="relationship">Directed relationship</option></select></Field>
    {kind !== 'fact' && <Field label={kind === 'belief' ? 'Held by' : 'From character'}><select className="select" value={holder} disabled={!!prior}
      onChange={e => { setHolder(e.target.value); if (target === e.target.value) setTarget(people.find(p => p.id !== e.target.value)?.id ?? ''); }}>{options(people)}</select></Field>}
    {kind === 'relationship' ? <Field label="Toward character"><select className="select" disabled={!!prior} value={target} onChange={e => setTarget(e.target.value)}>{options(people.filter(p => p.id !== holder))}</select></Field>
      : <Field label="Subject"><input className="input" value={subject} disabled={!!prior} onChange={e => setSubject(e.target.value)} /></Field>}
    <Field label="Property" hint="For example, ownership, trust or attraction."><input className="input" value={predicate} disabled={!!prior} onChange={e => setPredicate(e.target.value)} /></Field>
    {prior && <p>Previous value · {prior.value}</p>}
    <Field label="Value"><input className="input" value={value} onChange={e => setValue(e.target.value)} /></Field>
    <Field label="Certainty"><select className="select" value={certainty} onChange={e => setCertainty(e.target.value as typeof certainty)}>
      {(['known', 'believed', 'suspected', 'disputed', 'lie'] as const).map(c => <option key={c}>{c}</option>)}</select></Field>
    <Field label="Takes effect during"><select className="select" value={effective} onChange={e => setEffective(e.target.value)}><option value="">Story start</option>{options(scenes)}</select></Field>
    <Field label="First disclosed during"><select className="select" value={disclosed} onChange={e => setDisclosed(e.target.value)}><option value="">Story start</option>{options(scenes)}</select></Field>
    {sources.length ? <Field label="Approved source"><select className="select" value={revision} onChange={e => setRevision(e.target.value)}>
      {sources.map(s => <option key={s.id} value={s.revision}>{s.title} · {s.id}</option>)}</select></Field> : <p>Approve a passage to use it as evidence.</p>}
    {passage && <Field label="Source passage" hint="Select the supporting words, or enter them below."><textarea className="textarea" rows={5} readOnly value={passage.passage}
      onSelect={e => { const t = e.currentTarget; if (t.selectionEnd > t.selectionStart) { setStart(t.selectionStart); setQuote(t.value.slice(t.selectionStart, t.selectionEnd)); } }} /></Field>}
    <Field label="Supporting words"><textarea className="textarea" rows={2} value={quote} onChange={e => { setStart(undefined); setQuote(e.target.value); }} /></Field>
    {error && <p role="alert">{error}</p>}
    <div className="btn-row"><Button variant="primary" disabled={!passage || !quote.trim() || !value.trim() || !predicate.trim() || (kind === 'relationship' ? !target : !subject.trim())} onClick={save}>Record evidence</Button><Button onClick={cancel}>Cancel</Button></div>
  </fieldset>;
}

export function StoryEvidence({ character }: { character?: string }) {
  const { project } = useApp();
  const [scene, setScene] = useState(''), [side, setSide] = useState('leaving');
  const [perspective, setPerspective] = useState<ClaimPerspective>(character ? 'character' : 'author'), [person, setPerson] = useState(character ?? project?.characters[0]?.id ?? '');
  const [data, setData] = useState<{ key: string; view: ClaimView } | null>(null), [version, setVersion] = useState(0);
  const [edit, setEdit] = useState<{ basis: string; prior?: StoryClaim } | null>(null), [source, setSource] = useState<{ ref: StoryClaim['evidence']; record: ApprovedRevision } | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const key = new URLSearchParams({ scene, side, person, perspective }).toString();
  useEffect(() => {
    let live = true; setSource(null); setError('');
    get<ClaimView>('/claims?' + key).then(view => { if (live) setData({ key, view }); }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [key, version]);
  const view = data?.key === key ? data.view : null;
  const people = project?.characters.map(c => ({ id: c.id, label: c.bio.name })) ?? [];
  const scenes = project?.scenes.map((s, i) => ({ id: s.id, label: (i + 1) + '. ' + s.card.title + ' · ' + s.id })) ?? [];
  const name = (id: string) => people.find(p => p.id === id)?.label || id;
  function entry(c: StoryClaim, historic: boolean, conflict = false) {
    const title = c.kind === 'relationship' ? name(c.holder!) + ' toward ' + name(c.target!) : c.holder ? name(c.holder) + ' believes · ' + c.subject : c.subject;
    const sourceIndex = scenes.findIndex(s => s.id === c.evidence.scene), atIndex = scenes.findIndex(s => s.id === scene);
    const canRead = perspective === 'author' || (sourceIndex >= 0 && (sourceIndex < atIndex || (side === 'leaving' && sourceIndex === atIndex)));
    return <article key={c.id} className="card stack"><h3>{title}</h3><div>{c.predicate} · {c.value}</div><small>{c.certainty}{conflict && ' · conflicting accounts'}</small>
      <div className="btn-row">{canRead && <Button onClick={async () => {
        try { setSource({ ref: c.evidence, record: await get<ApprovedRevision>('/edition/revisions/' + c.evidence.revision) }); }
        catch (e) { setError((e as Error).message); }
      }}>Read cited passage</Button>}{!historic && perspective === 'author' && <Button disabled={!!edit} onClick={() => { setEdit({ basis: view!.basis, prior: c }); setNotice(''); }}>Record a change</Button>}</div></article>;
  }
  return <div className="page"><div className="page-inner stack lg"><h1>Story evidence</h1>
    <fieldset className="stack" disabled={!!edit}><legend>Show evidence at</legend>
      <Field label="Scene boundary"><select className="select" value={scene} onChange={e => setScene(e.target.value)}><option value="">Story start</option>{options(scenes)}</select></Field>
      {scene && <Field label="Moment"><select className="select" value={side} onChange={e => setSide(e.target.value)}><option value="entering">Entering the scene</option><option value="leaving">Leaving the scene</option></select></Field>}
      <Field label="Perspective"><select className="select" value={perspective} onChange={e => setPerspective(e.target.value as ClaimPerspective)}>
        <option value="author">All characters and book facts</option><option value="reader">Disclosed to the reader</option><option value="character">Character viewpoint</option></select></Field>
      {perspective === 'character' && <Field label="Viewpoint character"><select className="select" value={person} onChange={e => setPerson(e.target.value)}>{options(people)}</select></Field>}
    </fieldset>
    {view && !edit && perspective === 'author' && <div><Button onClick={() => { setEdit({ basis: view.basis }); setNotice(''); }}>Add story evidence</Button></div>}
    {edit && <ClaimEditor basis={edit.basis} prior={edit.prior} at={scene} people={people} scenes={scenes} finish={() => {
      setEdit(null); setNotice('Evidence recorded.'); setVersion(v => v + 1);
    }} cancel={() => setEdit(null)} />}
    {view && !view.rows.length && <p>No entries at this boundary.</p>}
    {view?.rows.map(c => entry(c, false, c.conflict))}
    {!!view?.history.length && <details><summary>Replaced entries ({view.history.length})</summary>{view.history.map(c => entry(c, true))}</details>}
    {source && <section className="card stack" aria-label="Cited passage"><h2>{source.record.card.title}</h2><p style={{ whiteSpace: 'pre-wrap' }}>
      {source.record.passage.slice(0, source.ref.start)}<mark>{source.record.passage.slice(source.ref.start, source.ref.end)}</mark>{source.record.passage.slice(source.ref.end)}</p>
      <div><Button onClick={() => setSource(null)}>Close cited passage</Button></div></section>}
    {error && <p role="alert">{error}</p>}<span role="status">{notice}</span>
  </div></div>;
}
