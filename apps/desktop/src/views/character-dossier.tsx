import { useEffect, useState } from 'react';
import { characterFields, voiceAuditions, type Trait, type TraitValues } from '@quillgon/core/character-fields';
import type { ApprovedRevision, CharacterProfileView } from '@quillgon/core';
import { CharacterPortrait } from './artwork';
import { Button, Field } from '../components/ui';
import { get, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';
import type { SceneSummary } from '../lib/types';

const groups = ['Physical', 'Personality', 'Psychology', 'Voice'] as const;
type Group = typeof groups[number];

export function CharacterDossier({ character, scenes }: { character: string; scenes: SceneSummary[] }) {
  const { refresh, go } = useApp();
  const [scene, setScene] = useState('');
  const [group, setGroup] = useState<Group>('Physical');
  const [view, setView] = useState<CharacterProfileView | null>(null);
  const [draft, setDraft] = useState<TraitValues>({});
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState<TraitValues>({}), [quotes, setQuotes] = useState<TraitValues>({});
  const [citation, setCitation] = useState<{ record: ApprovedRevision; start: number; end: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);
  const url = '/characters/' + character + '/profile' + (scene ? '?scene=' + encodeURIComponent(scene) : '');
  useEffect(() => {
    let current = true;
    setView(null); setEditing(false); setError(''); setCitation(null);
    get<CharacterProfileView>(url).then(result => { if (current) setView(result); }, e => { if (current) setError(String(e)); });
    return () => { current = false; };
  }, [url, version]);
  const initial = scene ? view?.current?.traits ?? {} : view?.initial ?? {};
  const dirty = editing && (JSON.stringify(draft) !== JSON.stringify(initial) || (scene && (
    reason !== (view?.current?.reason ?? '') || JSON.stringify(until) !== JSON.stringify(view?.current?.until ?? {}) || Object.keys(quotes).length > 0)));
  useUnsavedChanges(!!dirty, 'character dossier edits');
  const pending = scenes.filter(s => s.characterReview?.characters.some(c => c.id === character));
  const fields = characterFields.filter(f => f.group === group);
  const changeTrait = (key: Trait, value: string) => setDraft(old => ({ ...old, [key]: value }));
  const edit = () => {
    setDraft({ ...initial }); setReason(view?.current?.reason ?? ''); setUntil({ ...view?.current?.until }); setQuotes({});
    setEditing(true); setError(''); setNotice('');
  };
  async function save() {
    if (!view) return;
    setBusy(true); setError('');
    try {
      const traits = scene ? draft : Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== initial[key as Trait]));
      await put(url, { basis: view.basis, traits, reason, ...(scene ? { until, quotes } : {}) });
      setEditing(false); setNotice(scene ? 'Scene changes saved.' : 'Starting profile saved.'); setVersion(n => n + 1);
      await refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="card stack lg" aria-label="Character dossier">
    <div className="card-head"><h3 className="grow">Character dossier</h3><Button onClick={() => go('evidence', character)}>Beliefs and relationships</Button></div>
    {!!pending.length && <details><summary>{pending.length} {pending.length === 1 ? 'scene' : 'scenes'} to review</summary>
      <ul>{pending.map(s => <li key={s.id}><Button onClick={() => go('scene',s.id)}>{s.card.title || s.id}</Button></li>)}</ul>
    </details>}
    <Field label="Character at"><select className="select" value={scene} disabled={editing || busy} onChange={e => { setScene(e.target.value); setNotice(''); }}>
      <option value="">Story start</option>
      {scenes.map((s, i) => <option value={s.id} key={s.id}>{i + 1}. {s.card.title || s.id}</option>)}
    </select></Field>
    <CharacterPortrait id={character} scene={scene || undefined}/>
    <div className="btn-row" role="group" aria-label="Dossier sections">{groups.map(g =>
      <Button key={g} aria-pressed={group === g} variant={group === g ? 'primary' : 'default'} onClick={() => setGroup(g)}>{g}</Button>)}</div>
    {view && !editing && <>
      <dl className="stack">{fields.filter(f => view.entering[f.key] || view.leaving[f.key] || view.current?.traits[f.key] !== undefined).map(f =>
        <div key={f.key}><dt><strong>{f.label}</strong></dt>
          {scene && view.current?.traits[f.key] !== undefined ? <>
            <dd>Entering · {view.entering[f.key] || 'Unspecified'}</dd>
            <dd>Leaving · {view.leaving[f.key] || 'Unspecified'}</dd>
            {view.current.until?.[f.key] && <dd>Reverts before {scenes.find(s => s.id === view.current?.until?.[f.key])?.card.title || view.current.until[f.key]}</dd>}
            {view.current.evidence?.[f.key] && <dd><Button onClick={async () => {
              const ref = view.current!.evidence![f.key]!;
              try { const record = await get<ApprovedRevision>('/edition/revisions/' + ref.revision); setCitation({ record, start: ref.start, end: ref.end }); }
              catch (e) { setError((e as Error).message); }
            }}>Read evidence for {f.label.toLowerCase()}</Button></dd>}
          </> : <dd style={{ whiteSpace: 'pre-wrap' }}>{view.leaving[f.key]}</dd>}
        </div>)}</dl>
      {fields.every(f => !view.leaving[f.key] && !view.entering[f.key]) && <p className="muted">No {group.toLowerCase()} details recorded here.</p>}
      {view.current?.reason && <p>{view.current.reason}</p>}
      {citation && <section className="card stack"><h4>{citation.record.card.title}</h4><p style={{ whiteSpace: 'pre-wrap' }}>{citation.record.passage.slice(0, citation.start)}<mark>{citation.record.passage.slice(citation.start, citation.end)}</mark>{citation.record.passage.slice(citation.end)}</p><div><Button onClick={() => setCitation(null)}>Close cited passage</Button></div></section>}
      <div><Button onClick={edit}>{scene ? 'Edit changes at this scene' : 'Edit starting profile'}</Button></div>
      {!!view.changes.length && <details><summary>Character change history</summary>
        <ul>{view.changes.map(c => <li key={c.scene}>
          {scenes.some(s => s.id === c.scene) ? <Button onClick={() => { setScene(c.scene); setNotice(''); }}>{c.title}</Button> : c.title + ' · Unplaced'}
          {' · ' + Object.keys(c.traits).map(k => characterFields.find(f => f.key === k)?.label).join(', ')}{c.reason && ' · ' + c.reason}
        </li>)}</ul></details>}
    </>}
    {view && editing && <fieldset className="stack" disabled={busy}><legend>{scene ? 'Changes by the end of this scene' : 'Starting profile'}</legend>
      {group === 'Voice' && <details><summary>Compare two dialogue styles</summary>
        {voiceAuditions(character,scene).map(v => <section className="card stack" aria-label={v.label} key={v.label}>
          <h4>{v.label}</h4><blockquote>{v.traits.sample_lines}</blockquote>
          {Object.entries(v.traits).map(([key,value]) => { const label = characterFields.find(f => f.key === key)?.label ?? key;
            return <div key={key}><strong>{label}</strong><p>{value}</p><Button disabled={draft[key as Trait] === value}
              onClick={() => changeTrait(key as Trait,value)}>Use {label.toLowerCase()}</Button></div>;
          })}
        </section>)}</details>}
      {fields.map(f => {
        const override = Object.prototype.hasOwnProperty.call(draft, f.key);
        return <div key={f.key} className="stack">
          {scene && <label><input type="checkbox" checked={override} onChange={e => {
            if (e.target.checked) changeTrait(f.key, view.entering[f.key] ?? '');
            else setDraft(old => { const next = { ...old }; delete next[f.key]; return next; });
          }} /> Change {f.label.toLowerCase()}</label>}
          {(!scene || override) && <Field label={f.label} hint={scene ? 'Entering · ' + (view.entering[f.key] || 'Unspecified') : undefined}>
            <textarea className="textarea" rows={['age', 'height', 'weight', 'build'].includes(f.key) ? 1 : 2}
              value={draft[f.key] ?? ''} maxLength={16000} onChange={e => changeTrait(f.key, e.target.value)} />
          </Field>}
          {scene && override && <>
            <Field label={'Revert ' + f.label.toLowerCase() + ' before'}><select className="select" value={until[f.key] ?? ''} onChange={e => {
              const next = { ...until }; if (e.target.value) next[f.key] = e.target.value; else delete next[f.key]; setUntil(next);
            }}><option value="">Keep until another change</option>{view.later.map(id => <option value={id} key={id}>{scenes.find(s => s.id === id)?.card.title || id} · {id}</option>)}</select></Field>
            <Field label={'Supporting quote for ' + f.label.toLowerCase()} hint="Optional exact words from the approved passage."><textarea className="textarea" rows={2} value={quotes[f.key] ?? view.current?.evidence?.[f.key]?.quote ?? ''} onChange={e => setQuotes(old => ({ ...old, [f.key]: e.target.value }))} /></Field>
          </>}
        </div>;
      })}
      {scene && <Field label="Reason for this change"><textarea className="textarea" value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} /></Field>}
      <div className="btn-row"><Button variant="primary" disabled={!dirty} onClick={save}>Save profile</Button><Button onClick={() => { setEditing(false); setError(''); }}>Cancel</Button></div>
    </fieldset>}
    {error && <div role="alert">{error} <Button onClick={() => setVersion(n => n + 1)}>Reload saved profile</Button></div>}
    <span role="status">{busy ? 'Saving profile…' : notice}</span>
  </section>;
}
