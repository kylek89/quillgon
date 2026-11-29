import { useCallback, useEffect, useState } from 'react';
import type { ConnectionKind, PublicProfile, TaskRoute } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';

interface Settings {
  profiles: PublicProfile[]; vault: { mode: 'windows' | 'mounted' | 'passphrase'; unlocked: boolean; initialized: boolean };
  basis: string; tasks: string[]; assigned: Record<string, TaskRoute>;
}
type Probe = { at: string; outcome: string; models: string[]; endpoint: string | null; model: string | null };
const kindLabels: Record<ConnectionKind,string> = { openai: 'OpenAI', anthropic: 'Anthropic', 'openai-compatible': 'OpenAI-compatible', codex: 'Codex subscription' };
function Vault({ state, reload }: { state: Settings['vault']; reload: () => void }) {
  const [phrase, setPhrase] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function control(action: 'lock' | 'unlock') {
    setBusy(true); setError('');
    try { await post('/providers/vault', { action, passphrase: phrase }); setPhrase(''); reload(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  if (state.mode !== 'passphrase') return <p>{state.mode === 'windows' ? 'Windows protects credentials for this user account.' : 'The mounted device key protects credentials in this container.'}</p>;
  return <div className="stack">{state.unlocked ? <div><Button disabled={busy} onClick={() => control('lock')}>Lock device vault</Button></div> :
    <><Field label={state.initialized ? 'Vault passphrase' : 'New vault passphrase'} hint="At least eight characters. The vault locks when the studio restarts.">
      <input className="input" type="password" value={phrase} autoComplete={state.initialized ? 'current-password' : 'new-password'} onChange={e => setPhrase(e.target.value)} /></Field>
      <div><Button disabled={busy || phrase.length < 8} onClick={() => control('unlock')}>{state.initialized ? 'Unlock device vault' : 'Create device vault'}</Button></div></>}
    {error && <p role="alert">{error}</p>}</div>;
}

function Connection({ profile, unlocked, done, cancel }: { profile?: PublicProfile; unlocked: boolean; done: (id: string) => void; cancel: () => void }) {
  const [name, setName] = useState(profile?.name ?? ''), [provider, setProvider] = useState<ConnectionKind>(profile?.provider ?? 'openai-compatible');
  const [endpoint, setEndpoint] = useState(profile?.endpoint ?? ''), [model, setModel] = useState(profile?.model ?? '');
  const [inputRate, setInputRate] = useState(String(profile?.price_in ?? '')), [outputRate, setOutputRate] = useState(String(profile?.price_out ?? ''));
  const [key, setKey] = useState(''), [clear, setClear] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useUnsavedChanges(Boolean(key || clear || name !== (profile?.name ?? '') || endpoint !== (profile?.endpoint ?? '') ||
    model !== (profile?.model ?? '') || inputRate !== String(profile?.price_in ?? '') || outputRate !== String(profile?.price_out ?? '') || provider !== (profile?.provider ?? 'openai-compatible')), 'provider connection');
  async function save() {
    setBusy(true); setError('');
    try {
      const out = await post<PublicProfile>('/providers', { id: profile?.id, basis: profile?.basis, name, provider, endpoint, model,
        price_in: inputRate === '' ? null : Number(inputRate), price_out: outputRate === '' ? null : Number(outputRate),
        ...(clear || key ? { key: clear ? '' : key } : {}) });
      setKey(''); done(out.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset className="stack" disabled={busy}><legend>{profile ? 'Edit connection' : 'New connection'}</legend>
    <Field label="Connection name"><input className="input" value={name} onChange={e => setName(e.target.value)} /></Field>
    <Field label="Provider"><select className="select" value={provider} onChange={e => { setProvider(e.target.value as ConnectionKind); setEndpoint(''); }}>
      {Object.entries(kindLabels).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
    {provider !== 'codex' && <Field label="Provider base URL" hint={provider === 'openai-compatible' ? 'Enter the endpoint for this connection.' : 'Leave blank for the provider’s standard endpoint.'}>
      <input className="input" value={endpoint} onChange={e => setEndpoint(e.target.value)} /></Field>}
    <Field label="Connection model"><input className="input" value={model} onChange={e => setModel(e.target.value)} /></Field>
    {provider !== 'codex' && <details><summary>Token pricing</summary>
      <Field label="USD per million input tokens"><input className="input" type="number" min="0" step="any" value={inputRate} onChange={e => setInputRate(e.target.value)} /></Field>
      <Field label="USD per million output tokens"><input className="input" type="number" min="0" step="any" value={outputRate} onChange={e => setOutputRate(e.target.value)} /></Field></details>}
    {provider !== 'codex' && <><Field label={profile?.hasKey ? 'Replacement API key' : 'Connection API key'} hint={unlocked ? 'Stored encrypted on this device. Local endpoints may accept an empty key.' : 'Unlock the device vault to store a key.'}>
      <input className="input" type="password" autoComplete="new-password" disabled={!unlocked || clear} value={key} onChange={e => setKey(e.target.value)} /></Field>
      {profile?.hasKey && <label><input type="checkbox" checked={clear} onChange={e => setClear(e.target.checked)} /> Clear the saved key</label>}</>}
    {error && <p role="alert">{error}</p>}
    <div className="btn-row"><Button variant="primary" disabled={!name.trim() || (provider !== 'codex' && !model.trim())} onClick={save}>Save connection</Button><Button onClick={cancel}>Cancel</Button></div>
  </fieldset>;
}

function Routes({ settings, reload }: { settings: Settings; reload: () => void }) {
  const [task, setTask] = useState('write'), saved = settings.assigned[task];
  const [primary, setPrimary] = useState(saved?.primary ?? ''), [fallback, setFallback] = useState(saved?.fallback ?? '');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const dirty = primary !== (saved?.primary ?? '') || fallback !== (saved?.fallback ?? '');
  useUnsavedChanges(dirty, 'task routing');
  function choose(key: string) { setTask(key); setPrimary(settings.assigned[key]?.primary ?? ''); setFallback(settings.assigned[key]?.fallback ?? ''); setNotice(''); }
  const options = settings.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>);
  async function save() {
    setBusy(true); setError('');
    try { await put('/providers/routes', { task, basis: settings.basis, value: primary ? { primary, ...(fallback ? { fallback } : {}) } : null }); setNotice('Task route saved.'); reload(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const missing = (id: string) => id && !settings.profiles.some(p => p.id === id) ? <option value={id}>Unavailable on this device · {id.slice(0, 8)}</option> : null;
  return <fieldset className="stack" disabled={busy}><legend>Task routing for this book</legend>
    <Field label="Task"><select className="select" disabled={dirty} value={task} onChange={e => choose(e.target.value)}>
      {settings.tasks.map(t => <option key={t} value={t}>{t === 'default' ? 'Book default' : t}</option>)}</select></Field>
    <Field label="Primary connection"><select className="select" value={primary} onChange={e => { setPrimary(e.target.value); if (!e.target.value || e.target.value === fallback) setFallback(''); }}>
      <option value="">Inherit model settings</option>{missing(primary)}{options}</select></Field>
    <Field label="Fallback connection" hint="A temporary provider failure can send the same request once to the selected fallback."><select className="select" disabled={!primary} value={fallback} onChange={e => setFallback(e.target.value)}>
      <option value="">No fallback</option>{missing(fallback)}{settings.profiles.filter(p => p.id !== primary).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <div className="btn-row"><Button disabled={!dirty} onClick={save}>Save task route</Button>{dirty && <Button onClick={() => choose(task)}>Discard routing edits</Button>}</div>
    {error && <p role="alert">{error}</p>}<span role="status">{notice}</span>
  </fieldset>;
}

export function ProviderSettings() {
  const { project, refresh } = useApp();
  const [settings, setSettings] = useState<Settings | null>(null), [version, setVersion] = useState(0);
  const [selected, setSelected] = useState(''), [edit, setEdit] = useState<string | null>(null), [probes, setProbes] = useState<Probe[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const reload = useCallback(() => { setVersion(n => n + 1); void refresh(); }, [refresh]);
  useEffect(() => {
    let live = true;
    get<Settings>('/providers').then(s => { if (live) { setSettings(s); setSelected(id => id || s.profiles[0]?.id || ''); } }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [project?.dir, version]);
  useEffect(() => {
    let live = true; setProbes([]);
    if (selected) get<Probe[]>('/providers/' + selected + '/probes').then(p => { if (live) setProbes(p); }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [selected, version]);
  async function probe() {
    setBusy(true); setError('');
    try { setProbes(await post<Probe[]>('/providers/' + selected + '/probes')); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="card stack lg" aria-label="Provider connections"><h3>Provider connections</h3>
    <p>Credentials and connection details stay on this device. Books and backups carry the selected connection IDs. Testing a connection requests the provider’s model list.</p>
    {error && <p role="alert">{error}</p>}{settings && <>
      <Vault state={settings.vault} reload={reload} />
      {edit !== null ? <Connection key={edit} profile={settings.profiles.find(p => p.id === edit)} unlocked={settings.vault.unlocked}
        done={id => { setSelected(id); setEdit(null); setNotice('Connection saved.'); reload(); }} cancel={() => setEdit(null)} /> :
        <>{!!settings.profiles.length && <Field label="Saved connection"><select className="select" disabled={busy} value={selected} onChange={e => setSelected(e.target.value)}>
          {settings.profiles.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model || 'Account default'}</option>)}</select></Field>}
          <div className="btn-row"><Button onClick={() => setEdit('new')}>Add connection</Button>{selected && <><Button onClick={() => setEdit(selected)}>Edit connection</Button>
            <Button disabled={busy} onClick={probe}>{busy ? 'Testing connection…' : 'Test connection'}</Button></>}</div>
          {!!probes.length && <details open><summary>Connection checks</summary><ul>{probes.map((p,i) => <li key={i}>{new Date(p.at).toLocaleString()} · {p.outcome}
            {p.endpoint && <div>{p.endpoint}</div>}{!!p.models.length && <details><summary>{p.models.length} available {p.models.length === 1 ? 'model' : 'models'}</summary><ul>{p.models.map(m => <li key={m}>{m}</li>)}</ul></details>}</li>)}</ul></details>}</>}
      <Routes settings={settings} reload={reload} /><span role="status">{notice}</span>
    </>}
  </section>;
}
