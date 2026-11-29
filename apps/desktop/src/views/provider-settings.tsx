import { useCallback, useEffect, useState } from 'react';
import type { ConnectionKind, PublicProfile, TaskRoute } from '@quillgon/core';
import { ModelTier } from '@quillgon/core/schemas';
import { Button, Field } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';

interface Settings {
  profiles: PublicProfile[];
  shared: boolean; basis: string; tasks: string[]; assigned: Record<string, TaskRoute>;
}
type Probe = { at: string; outcome: string; models: string[]; endpoint: string | null; model: string | null };
const openRouterEndpoint = 'https://openrouter.ai/api/v1';
type ProviderChoice = ConnectionKind | 'openrouter';
const kindLabels: Record<ProviderChoice,string> = { openrouter: 'Open Router', openai: 'OpenAI', anthropic: 'Anthropic', 'openai-compatible': 'Custom', codex: 'Codex subscription' };
function providerChoice(profile: PublicProfile): ProviderChoice {
  return profile.provider === 'openai-compatible' && profile.endpoint === openRouterEndpoint ? 'openrouter' : profile.provider;
}

function Connection({ profile, done, cancel }: { profile?: PublicProfile; done: (id: string) => void; cancel: () => void }) {
  const originalProvider = profile ? providerChoice(profile) : 'openai-compatible';
  const [name, setName] = useState(profile?.name ?? ''), [provider, setProvider] = useState<ProviderChoice>(originalProvider);
  const [endpoint, setEndpoint] = useState(profile?.endpoint ?? ''), [model, setModel] = useState(profile?.model ?? '');
  const [inputRate, setInputRate] = useState(String(profile?.price_in ?? '')), [outputRate, setOutputRate] = useState(String(profile?.price_out ?? ''));
  const [key, setKey] = useState(''), [clear, setClear] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useUnsavedChanges(Boolean(key || clear || name !== (profile?.name ?? '') || endpoint !== (profile?.endpoint ?? '') ||
    model !== (profile?.model ?? '') || inputRate !== String(profile?.price_in ?? '') || outputRate !== String(profile?.price_out ?? '') || provider !== originalProvider), 'provider connection');
  function chooseProvider(choice: ProviderChoice) {
    setProvider(choice);
    setEndpoint(choice === 'openrouter' ? openRouterEndpoint : '');
    if (!name || name === kindLabels[provider]) setName(kindLabels[choice]);
  }
  async function save() {
    setBusy(true); setError('');
    try {
      const out = await post<PublicProfile>('/providers', { id: profile?.id, basis: profile?.basis, name, provider: provider === 'openrouter' ? 'openai-compatible' : provider, endpoint, model,
        price_in: inputRate === '' ? null : Number(inputRate), price_out: outputRate === '' ? null : Number(outputRate),
        ...(clear || key ? { key: clear ? '' : key } : {}) });
      setKey(''); done(out.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset className="stack" disabled={busy}><legend>{profile ? 'Edit connection' : 'New connection'}</legend>
    <Field label="Connection name"><input className="input" value={name} onChange={e => setName(e.target.value)} /></Field>
    <Field label="Provider"><select className="select" value={provider} onChange={e => chooseProvider(e.target.value as ProviderChoice)}>
      {Object.entries(kindLabels).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
    {provider !== 'codex' && provider !== 'openrouter' && <Field label="Provider base URL" hint={provider === 'openai-compatible' ? 'Enter the base URL of your OpenAI-compatible server, including its API path.' : 'Leave blank for the provider’s standard endpoint.'}>
      <input className="input" value={endpoint} onChange={e => setEndpoint(e.target.value)} /></Field>}
    <Field label="Connection model"><input className="input" value={model} onChange={e => setModel(e.target.value)} /></Field>
    {provider !== 'codex' && <details><summary>Token pricing</summary>
      <Field label="USD per million input tokens"><input className="input" type="number" min="0" step="any" value={inputRate} onChange={e => setInputRate(e.target.value)} /></Field>
      <Field label="USD per million output tokens"><input className="input" type="number" min="0" step="any" value={outputRate} onChange={e => setOutputRate(e.target.value)} /></Field></details>}
    {provider !== 'codex' && <><Field label={profile?.hasKey ? 'Replacement API key' : 'Connection API key'} hint="Saved on this device for future sessions.">
      <input className="input" type="password" autoComplete="new-password" disabled={clear} value={key} onChange={e => setKey(e.target.value)} /></Field>
      {(profile?.hasKey || profile?.needsKey) && <label><input type="checkbox" checked={clear} onChange={e => setClear(e.target.checked)} /> Clear the saved key</label>}</>}
    {error && <p role="alert">{error}</p>}
    <div className="btn-row"><Button variant="primary" disabled={!name.trim() || (provider !== 'codex' && !model.trim())} onClick={save}>Save connection</Button><Button onClick={cancel}>Cancel</Button></div>
  </fieldset>;
}

function Routes({ settings, reload }: { settings: Settings; reload: () => void }) {
  const [task, setTask] = useState('default'), saved = settings.assigned[task];
  const [primary, setPrimary] = useState(saved?.primary ?? ''), [fallback, setFallback] = useState(saved?.fallback ?? '');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const dirty = primary !== (saved?.primary ?? '') || fallback !== (saved?.fallback ?? '');
  useUnsavedChanges(dirty, 'task routing');
  function choose(key: string) { setTask(key); setPrimary(settings.assigned[key]?.primary ?? ''); setFallback(settings.assigned[key]?.fallback ?? ''); setNotice(''); }
  const options = settings.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>);
  async function save() {
    setBusy(true); setError('');
    try { await put('/providers/routes', { task, basis: settings.basis, value: primary ? { primary, ...(fallback ? { fallback } : {}) } : null }); setNotice('Task route saved for all books.'); reload(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const missing = (id: string) => id && !settings.profiles.some(p => p.id === id) ? <option value={id}>Unavailable on this device · {id.slice(0, 8)}</option> : null;
  return <fieldset className="stack" disabled={busy}><legend>Task routing for all books</legend>
    <Field label="Task"><select className="select" disabled={dirty} value={task} onChange={e => choose(e.target.value)}>
      {settings.tasks.map(t => <option key={t} value={t}>{t === 'default' ? 'Default for all books' : t}</option>)}</select></Field>
    <Field label="Primary connection"><select className="select" value={primary} onChange={e => { setPrimary(e.target.value); if (!e.target.value || e.target.value === fallback) setFallback(''); }}>
      <option value="">Inherit model settings</option>{missing(primary)}{options}</select></Field>
    <Field label="Fallback connection" hint="A temporary provider failure can send the same request once to the selected fallback."><select className="select" disabled={!primary} value={fallback} onChange={e => setFallback(e.target.value)}>
      <option value="">No fallback</option>{missing(fallback)}{settings.profiles.filter(p => p.id !== primary).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <div className="btn-row"><Button disabled={settings.shared && !dirty} onClick={save}>Save task route</Button>{dirty && <Button onClick={() => choose(task)}>Discard routing edits</Button>}</div>
    {error && <p role="alert">{error}</p>}<span role="status">{notice}</span>
  </fieldset>;
}

function RoutedModelTiers({ settings, offline }: { settings: Settings; offline: boolean }) {
  const { assigned, profiles } = settings;
  const profileFor = (id: string) => profiles.find(p => p.id === id);
  const primary = profileFor(assigned.default.primary);
  const provider = primary ? kindLabels[providerChoice(primary)] : '';
  const overrides = Object.entries(assigned).filter(([task]) => task !== 'default');
  return <section className="card stack" aria-labelledby="routed-tiers-title">
    <h3 id="routed-tiers-title">Model tiers for all books</h3>
    <p className="muted">These tiers use the default connection selected in Task routing.</p>
    {offline && <p role="status">Studio is running offline. The connections below apply when live models are enabled.</p>}
    <table className="table" aria-label="Default provider and model by tier">
      <thead><tr><th scope="col">Tier</th><th scope="col">Provider</th><th scope="col">Model</th></tr></thead>
      <tbody>{ModelTier.options.map(tier => <tr key={tier}>
        <th scope="row">{tier}</th>
        <td>{primary?.name ?? 'Unavailable connection'}{primary && primary.name !== provider && <span className="muted"> · {provider}</span>}</td>
        <td className="mono">{primary ? primary.model || 'Account default' : 'Unavailable'}</td>
      </tr>)}</tbody>
    </table>
    {assigned.default.fallback && <p>Fallback connection · {profileFor(assigned.default.fallback)?.name ?? 'Unavailable connection'}</p>}
    {overrides.length > 0 && <details><summary>Task-specific connections ({overrides.length})</summary>
      <ul>{overrides.map(([task, route]) => {
        const connection = profileFor(route.primary);
        return <li key={task}><strong>{task}</strong> · {connection?.name ?? 'Unavailable connection'}{connection && ' · ' + (connection.model || 'Account default')}</li>;
      })}</ul>
    </details>}
  </section>;
}

export function ProviderSettings() {
  const { project, refresh } = useApp();
  const [settings, setSettings] = useState<Settings | null>(null), [version, setVersion] = useState(0);
  const [selected, setSelected] = useState(''), [edit, setEdit] = useState<string | null>(null), [probes, setProbes] = useState<Probe[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const reload = useCallback(() => { setVersion(n => n + 1); void refresh(); }, [refresh]);
  useEffect(() => {
    let live = true;
    get<Settings>('/providers').then(s => {
      if (!live) return;
      setSettings(s);
      setSelected(id => [id,s.assigned.default?.primary].find(value => s.profiles.some(p => p.id===value)) ?? s.profiles[0]?.id ?? '');
    }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [project?.dir, project?.modelSettings.basis, version]);
  useEffect(() => {
    let live = true; setProbes([]);
    if (selected) get<Probe[]>('/providers/' + selected + '/probes').then(p => { if (live) setProbes(p); }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [selected, version]);
  const selectedProfile = settings?.profiles.find(p => p.id === selected);
  async function probe() {
    setBusy(true); setError('');
    try { setProbes(await post<Probe[]>('/providers/' + selected + '/probes')); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <><section className="card stack lg" aria-label="Provider connections"><h3>Provider connections</h3>
    <p>Save a connection once and use it across your library. The default applies to every writing task unless you choose a connection for that task.</p>
    {error && <p role="alert">{error}</p>}{settings && <>
      {settings.shared && settings.assigned.default && <p><strong>Default for all books</strong>{' · '}
        {settings.profiles.find(p => p.id === settings.assigned.default.primary)?.name ?? 'Unavailable connection'}</p>}
      {edit !== null ? <Connection key={edit} profile={settings.profiles.find(p => p.id === edit)}
        done={id => { setSelected(id); setEdit(null); setNotice('Connection saved.'); reload(); }} cancel={() => setEdit(null)} /> :
        <>{!!settings.profiles.length && <Field label="Saved connection"><select className="select" disabled={busy} value={selected} onChange={e => setSelected(e.target.value)}>
          {settings.profiles.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model || 'Account default'}</option>)}</select></Field>}
          {selectedProfile?.needsKey && <p role="status">Enter the API key once to reconnect this saved connection.</p>}
          <div className="btn-row"><Button onClick={() => setEdit('new')}>Add connection</Button>{selected && <><Button onClick={() => setEdit(selected)}>{selectedProfile?.needsKey ? 'Enter API key' : 'Edit connection'}</Button>
            <Button disabled={busy} onClick={probe}>{busy ? 'Testing connection…' : 'Test connection'}</Button></>}</div>
          {!!probes.length && <details open><summary>Connection checks</summary><ul>{probes.map((p,i) => <li key={i}>{new Date(p.at).toLocaleString()} · {p.outcome}
            {p.endpoint && <div>{p.endpoint}</div>}{!!p.models.length && <details><summary>{p.models.length} available {p.models.length === 1 ? 'model' : 'models'}</summary><ul>{p.models.map(m => <li key={m}>{m}</li>)}</ul></details>}</li>)}</ul></details>}</>}
      <Routes settings={settings} reload={reload} /><span role="status">{notice}</span>
    </>}
  </section>
    {settings?.assigned.default && <RoutedModelTiers settings={settings} offline={project?.mode === 'offline'} />}
  </>;
}
