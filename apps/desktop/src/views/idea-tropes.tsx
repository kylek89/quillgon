import { useState } from 'react';
import type { IdeaBoard } from '../lib/types';
import { Button } from '../components/ui';

type Preference = IdeaBoard['trope_preferences'][number];
type SaveTrope = (trope: string, choice: Preference['choice'] | null, note: string) => Promise<void>;

function TropeRow({ trope, saved, onSave }: { trope: string; saved?: Preference; onSave: SaveTrope }) {
  const [choice, setChoice] = useState<Preference['choice'] | ''>(saved?.choice ?? '');
  const [note, setNote] = useState(saved?.note ?? '');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const changed = choice !== (saved?.choice ?? '') || (!!choice && note.trim() !== (saved?.note ?? ''));
  async function save() {
    setSaving(true);
    try { await onSave(trope, choice || null, choice ? note.trim() : ''); setEditing(false); }
    catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  return <li className="trope-row">
    <span className="trope-name">{trope}</span>
    <select className="select" aria-label={'Direction for ' + trope} value={choice} disabled={saving}
      onChange={e => { setChoice(e.target.value as typeof choice); setEditing(true); setError(''); }}>
      <option value="">Undecided</option><option value="keep">Keep</option><option value="twist">Twist</option><option value="avoid">Avoid</option>
    </select>
    {editing ? <div className="trope-detail stack">
      {choice && <input className="input" aria-label={'Note for ' + trope} value={note} disabled={saving}
        onChange={e => setNote(e.target.value)} placeholder={choice === 'twist' ? 'What should change? (optional)' : 'Your note (optional)'} />}
      {error && <p role="alert">{error}</p>}
      <div className="btn-row"><Button size="sm" disabled={!changed || saving} onClick={save}>Save choice</Button>
        <Button variant="ghost" size="sm" disabled={saving} onClick={() => {
          setChoice(saved?.choice ?? ''); setNote(saved?.note ?? ''); setEditing(false); setError('');
        }}>Cancel</Button></div>
    </div> : saved && <div className="trope-detail">
      {saved.note && <span className="muted">{saved.note} </span>}
      <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>{saved.note ? 'Edit note' : 'Add note'}</Button>
    </div>}
  </li>;
}

export function IdeaTropes({ board, onSave }: { board: IdeaBoard; onSave: SaveTrope }) {
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [own, setOwn] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const prefs = new Map(board.trope_preferences.map(p => [p.trope.toLowerCase(), p]));
  const tropes = [...new Map([...board.cliches, ...board.trope_preferences.map(p => p.trope)].map(t => [t.toLowerCase(), t])).values()];
  const visible = all ? tropes : tropes.slice(0, 6);
  return <section className="card" aria-label="Familiar tropes">
    <div className="card-head"><h3>Familiar tropes</h3><span className="grow" />
      <Button variant="ghost" size="sm" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add a trope'}</Button></div>
    <p className="muted">Keep the tropes you enjoy, give one a twist, or choose what to avoid. Undecided tropes are fair game.</p>
    {adding && <form className="btn-row" onSubmit={async e => {
      e.preventDefault(); const text = own.trim(); if (!text || working) return;
      setWorking(true); setError('');
      try {
        if (!tropes.some(t => t.toLowerCase() === text.toLowerCase())) await onSave(text, null, '');
        setOwn(''); setAdding(false); setAll(true);
      } catch (err) { setError((err as Error).message); } finally { setWorking(false); }
    }}><input className="input grow" aria-label="Your trope" value={own} onChange={e => setOwn(e.target.value)} />
      <Button type="submit" size="sm" disabled={!own.trim() || working}>Add to list</Button>{error && <p role="alert">{error}</p>}</form>}
    {!!visible.length && <ul className="trope-list">{visible.map(trope => {
      const saved = prefs.get(trope.toLowerCase());
      return <TropeRow key={JSON.stringify([trope, saved?.choice, saved?.note])} trope={trope} saved={saved} onSave={onSave} />;
    })}</ul>}
    {tropes.length > 6 && <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? 'Show fewer tropes' : 'Show all ' + tropes.length + ' tropes'}</Button>}
  </section>;
}
