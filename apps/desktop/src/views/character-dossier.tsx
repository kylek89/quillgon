import { useEffect, useState } from 'react';
import { characterFields, type Trait, type TraitValues } from '@quillgon/core/character-fields';
import type { CharacterProfileView } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { get, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';
import type { SceneSummary } from '../lib/types';

const groups = ['Physical', 'Personality', 'Psychology', 'Voice'] as const;
type Group = typeof groups[number];

export function CharacterDossier({ character, scenes }: { character: string; scenes: SceneSummary[] }) {
  const { refresh } = useApp();
  const [scene, setScene] = useState('');
  const [group, setGroup] = useState<Group>('Physical');
  const [view, setView] = useState<CharacterProfileView | null>(null);
  const [draft, setDraft] = useState<TraitValues>({});
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);
  const url = '/characters/' + character + '/profile' + (scene ? '?scene=' + encodeURIComponent(scene) : '');
  useEffect(() => {
    let current = true;
    setView(null); setEditing(false); setError('');
    get<CharacterProfileView>(url).then(result => { if (current) setView(result); }, e => { if (current) setError(String(e)); });
    return () => { current = false; };
  }, [url, version]);
  const initial = scene ? view?.current?.traits ?? {} : view?.initial ?? {};
  const dirty = editing && (JSON.stringify(draft) !== JSON.stringify(initial) || (scene && reason !== (view?.current?.reason ?? '')));
  useUnsavedChanges(!!dirty, 'character dossier edits');
  const fields = characterFields.filter(f => f.group === group);
  const changeTrait = (key: Trait, value: string) => setDraft(old => ({ ...old, [key]: value }));
  const edit = () => {
    setDraft({ ...initial }); setReason(view?.current?.reason ?? '');
    setEditing(true); setError(''); setNotice('');
  };
  async function save() {
    if (!view) return;
    setBusy(true); setError('');
    try {
      const traits = scene ? draft : Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== initial[key as Trait]));
      await put(url, { basis: view.basis, traits, reason });
      setEditing(false); setNotice(scene ? 'Scene changes saved.' : 'Starting profile saved.'); setVersion(n => n + 1);
      await refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="card stack lg" aria-label="Character dossier">
    <div className="card-head"><h3>Character dossier</h3></div>
    <Field label="Character at"><select className="select" value={scene} disabled={editing || busy} onChange={e => { setScene(e.target.value); setNotice(''); }}>
      <option value="">Story start</option>
      {scenes.map((s, i) => <option value={s.id} key={s.id}>{i + 1}. {s.card.title || s.id}</option>)}
    </select></Field>
    <div className="btn-row" role="group" aria-label="Dossier sections">{groups.map(g =>
      <Button key={g} aria-pressed={group === g} variant={group === g ? 'primary' : 'default'} onClick={() => setGroup(g)}>{g}</Button>)}</div>
    {view && !editing && <>
      <dl className="stack">{fields.filter(f => view.entering[f.key] || view.leaving[f.key] || view.current?.traits[f.key] !== undefined).map(f =>
        <div key={f.key}><dt><strong>{f.label}</strong></dt>
          {scene && view.current?.traits[f.key] !== undefined ? <>
            <dd>Entering · {view.entering[f.key] || 'Unspecified'}</dd>
            <dd>Leaving · {view.leaving[f.key] || 'Unspecified'}</dd>
          </> : <dd style={{ whiteSpace: 'pre-wrap' }}>{view.leaving[f.key]}</dd>}
        </div>)}</dl>
      {fields.every(f => !view.leaving[f.key] && !view.entering[f.key]) && <p className="muted">No {group.toLowerCase()} details recorded here.</p>}
      {view.current?.reason && <p>{view.current.reason}</p>}
      <div><Button onClick={edit}>{scene ? 'Edit changes at this scene' : 'Edit starting profile'}</Button></div>
      {!!view.changes.length && <details><summary>Character change history</summary>
        <ul>{view.changes.map(c => <li key={c.scene}>
          {scenes.some(s => s.id === c.scene) ? <Button onClick={() => { setScene(c.scene); setNotice(''); }}>{c.title}</Button> : c.title + ' · Unplaced'}
          {' · ' + Object.keys(c.traits).map(k => characterFields.find(f => f.key === k)?.label).join(', ')}{c.reason && ' · ' + c.reason}
        </li>)}</ul></details>}
    </>}
    {view && editing && <fieldset className="stack" disabled={busy}><legend>{scene ? 'Changes by the end of this scene' : 'Starting profile'}</legend>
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
        </div>;
      })}
      {scene && <Field label="Reason for this change"><textarea className="textarea" value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} /></Field>}
      <div className="btn-row"><Button variant="primary" disabled={!dirty} onClick={save}>Save profile</Button><Button onClick={() => { setEditing(false); setError(''); }}>Cancel</Button></div>
    </fieldset>}
    {error && <div role="alert">{error} <Button onClick={() => setVersion(n => n + 1)}>Reload saved profile</Button></div>}
    <span role="status">{busy ? 'Saving profile…' : notice}</span>
  </section>;
}
