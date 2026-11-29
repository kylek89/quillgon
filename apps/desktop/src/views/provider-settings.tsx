import { useCallback, useEffect, useState } from 'react';
import type { ConnectionKind, PublicProfile, TaskRoute } from '@quillgon/core';
import { DEFAULT_AGENT_TIERS, DEFAULT_MODELS, TASK_AGENTS, tierRoute } from '@quillgon/core/schemas';
import { ConnectionModel, ModelTiers, type ModelCatalogs } from './model-tiers';
import { Button, Field } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';

interface Settings {
  profiles: PublicProfile[]; catalogs: ModelCatalogs;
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
  const { project } = useApp();
  const [task, setTask] = useState('default'), saved = settings.assigned[task] ?? null;
  const [edit, setEdit] = useState<TaskRoute | null | undefined>();
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const current = edit === undefined ? saved : edit;
  const dirty = (['primary','model','fallback','fallback_model'] as const).some(key => current?.[key] !== saved?.[key]);
  useUnsavedChanges(dirty, 'task routing');
  const find = (id?: string) => settings.profiles.find(p => p.id === id);
  const primary = find(current?.primary), fallback = find(current?.fallback);
  const options = settings.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>);
  const missing = (id?: string) => id && !find(id) ? <option value={id}>Unavailable on this device · {id.slice(0, 8)}</option> : null;
  const config = project!.modelSettings;
  const agent = TASK_AGENTS[task as keyof typeof TASK_AGENTS];
  const tier = agent && (config.agents[agent] ?? DEFAULT_AGENT_TIERS[agent]);
  const inherited = tier && tierRoute(config, tier);
  const connection = inherited && find(inherited.primary);
  const inheritedModel = inherited ? inherited.model || connection?.model || (connection ? 'Account default' : 'Unavailable connection') : tier && (config.models[tier] ?? DEFAULT_MODELS[tier]).model;
  const taskRoutes = Object.entries(settings.assigned).filter(([key]) => key !== 'default');
  function describe(id: string, model?: string) {
    const profile = find(id);
    return [profile?.name ?? 'Unavailable connection', model || profile?.model || 'Account default'].join(' · ');
  }
  const [reset, setReset] = useState(0);
  function choose(key: string) { setReset(n => n + 1); setTask(key); setEdit(undefined); setNotice(''); setError(''); }
  async function save() {
    setBusy(true); setError('');
    try { await put('/providers/routes', { task, basis: settings.basis, value: current }); setNotice('Task route saved for all books.'); reload(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <fieldset className="stack" disabled={busy}><legend>Task routing for all books</legend>
    {!!taskRoutes.length && <details><summary>Assigned tasks ({taskRoutes.length})</summary><ul>
      {taskRoutes.map(([key, route]) => <li key={key}><strong>{key}</strong>{' · ' + describe(route.primary, route.model)}
        {route.fallback && ' · Fallback ' + describe(route.fallback, route.fallback_model)}</li>)}
    </ul></details>}
    <Field label="Task"><select className="select" disabled={dirty} value={task} onChange={e => choose(e.target.value)}>
      {settings.tasks.map(t => <option key={t} value={t}>{t === 'default' ? 'Default for all books' : t}</option>)}</select></Field>
    <Field label="Primary connection"><select className="select" value={current?.primary ?? ''} onChange={e => {
      const id = e.target.value;
      setEdit(id ? { primary: id, ...(current?.fallback && id !== current.fallback ? { fallback: current.fallback, fallback_model: current.fallback_model } : {}) } : null);
    }}>
      <option value="">{tier ? 'Inherit from ' + tier + ' tier' : 'Use model tiers'}</option>{missing(current?.primary)}{options}</select></Field>
    {!current && tier && <p className="muted">{tier} · {connection && connection.name + ' · '}{inheritedModel || 'Account default'}</p>}
    {primary && current && <Field label="Primary model"><ConnectionModel key={primary.id + task + reset} label="Primary model" profile={primary} catalog={settings.catalogs[primary.id]} reload={reload}
      value={current.model} onChange={model => setEdit({ ...current, model: model || undefined })} /></Field>}
    <Field label="Fallback connection" hint="A temporary provider failure can send the same request once to the selected fallback."><select className="select" disabled={!current} value={current?.fallback ?? ''}
      onChange={e => current && setEdit({ ...current, fallback: e.target.value || undefined, fallback_model: undefined })}>
      <option value="">No fallback</option>{missing(current?.fallback)}{settings.profiles.filter(p => p.id !== current?.primary).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    {fallback && current && <Field label="Fallback model"><ConnectionModel key={fallback.id + task + reset} label="Fallback model" profile={fallback} catalog={settings.catalogs[fallback.id]} reload={reload}
      value={current.fallback_model} onChange={model => setEdit({ ...current, fallback_model: model || undefined })} /></Field>}
    <div className="btn-row"><Button disabled={settings.shared && !dirty} onClick={save}>Save task route</Button>{dirty && <Button onClick={() => choose(task)}>Discard routing edits</Button>}</div>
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
    try { setProbes(await post<Probe[]>('/providers/' + selected + '/probes')); reload(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <><section className="card stack lg" aria-label="Provider connections"><h3>Provider connections</h3>
    <p>Save a connection once and use it across your library. Tasks use their tier’s provider and model unless you assign the task its own connection.</p>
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
    {settings && <ModelTiers profiles={settings.profiles} catalogs={settings.catalogs} reload={reload} />}
  </>;
}
