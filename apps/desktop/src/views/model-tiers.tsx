import { useState } from 'react';
import { Star } from 'lucide-react';
import type { PublicProfile, SharedModels } from '@quillgon/core';
import { AgentName, CODEX_MODELS, DEFAULT_AGENT_TIERS, DEFAULT_MODELS, ModelTier, tierRoute, type ModelConfig } from '@quillgon/core/schemas';
import { Button, Field } from '../components/ui';
import { put } from '../lib/api';
import { useApp } from '../lib/app';
import { useUnsavedChanges } from '../lib/unsaved';

type ModelCatalog = { models: string[]; favorites: string[] };
export type ModelCatalogs = Record<string, ModelCatalog>;
const builtIns: Record<ModelConfig['provider'], string> = {
  openai: 'OpenAI API', codex: 'Codex subscription', anthropic: 'Anthropic', 'openai-compatible': 'Custom endpoint', offline: 'Offline',
};

export function ConnectionModel({ label, profile, catalog, value = '', onChange, reload }: {
  label: string; profile: PublicProfile; catalog?: ModelCatalog; value?: string; onChange: (value: string) => void; reload: () => void;
}) {
  const [manual, setManual] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const { models = [], favorites = [] } = catalog ?? {};
  const custom = manual || (!!value && !models.includes(value) && !favorites.includes(value));
  const selected = (custom ? value : value || profile.model).trim();
  const favorite = favorites.includes(selected);
  async function toggleFavorite() {
    setBusy(true); setError('');
    try { await put('/providers/' + profile.id + '/favorites', { model: selected, favorite: !favorite }); reload(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="stack">
    <div className="model-picker"><select className="select" aria-label={label} value={custom ? ':custom' : value} onChange={e => {
      setManual(e.target.value === ':custom');
      if (e.target.value !== ':custom') onChange(e.target.value);
    }}>
      <option value="">Connection model · {profile.model || 'Account default'}</option>
      {!!favorites.length && <optgroup label="Favorites">{favorites.map(model => <option key={model}>{model}</option>)}</optgroup>}
      <optgroup label="Available models">{models.filter(model => !favorites.includes(model) && (model !== profile.model || model === value)).map(model => <option key={model}>{model}</option>)}</optgroup>
      <option value=":custom">Enter model ID…</option>
    </select>
    <Button type="button" iconOnly icon={<Star size={16} fill={favorite ? 'currentColor' : 'none'} />} tip="Favorite model"
      aria-label={'Favorite ' + (selected || 'model')} aria-pressed={favorite} disabled={busy || !selected} onClick={toggleFavorite} /></div>
    {custom && <input className="input mono" aria-label={label + ' ID'} placeholder="Model ID" value={value} onChange={e => onChange(e.target.value)} />}
    {error && <span role="alert">{error}</span>}
  </div>;
}

function modelOptions(profiles: PublicProfile[], defaultName?: string) {
  return <>
    <option value="inherit">Use library default{defaultName ? ' · ' + defaultName : ''}</option>
    {profiles.length > 0 && <optgroup label="Saved connections">{profiles.map(profile =>
      <option key={profile.id} value={profile.id}>{profile.name}</option>)}</optgroup>}
    <optgroup label="Built-in providers">{Object.entries(builtIns).map(([id, label]) =>
      <option key={id} value={'base:' + id}>{label}</option>)}</optgroup>
  </>;
}

function builtInModel(provider: ModelConfig['provider'], tier: ModelTier): ModelConfig {
  if (provider === 'openai') return DEFAULT_MODELS[tier];
  if (provider === 'codex') return CODEX_MODELS[tier];
  return { provider, model: provider === 'offline' ? 'offline' : provider === 'anthropic' ? 'claude-sonnet-5-5' : '', price_in: 0, price_out: 0 };
}

export function ModelTiers({ profiles, catalogs, reload }: { profiles: PublicProfile[]; catalogs: ModelCatalogs; reload: () => void }) {
  const { project, refresh } = useApp();
  const defaults = project!.modelSettings;
  const [draft, setDraft] = useState<typeof defaults | null>(null);
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const config = draft ?? defaults;
  const defaultRoute = config.provider_routes?.default;
  const defaultName = profiles.find(p => p.id === defaultRoute?.primary)?.name;
  const tiers = ModelTier.options;
  useUnsavedChanges(!!draft, 'model tiers');

  function edit(changes: Partial<SharedModels>) {
    setNotice(''); setError(''); setDraft({ ...config, ...changes });
  }
  function choose(targets: readonly ModelTier[], value: string) {
    const routes = { ...config.tier_routes }, models = { ...config.models };
    for (const tier of targets) {
      if (value === 'inherit') delete routes[tier];
      else if (value.startsWith('base:')) {
        const provider = value.slice(5) as ModelConfig['provider'];
        routes[tier] = null;
        if (models[tier]?.provider !== provider) models[tier] = builtInModel(provider, tier);
      } else routes[tier] = { primary: value };
    }
    edit({ models, tier_routes: routes });
  }
  function base(tier: ModelTier) { return config.models[tier] ?? DEFAULT_MODELS[tier]; }
  function editBase(tier: ModelTier, patch: Partial<ModelConfig>) {
    edit({ models: { ...config.models, [tier]: { ...base(tier), ...patch } } });
  }
  async function save() {
    if (!draft || busy) return;
    setBusy(true); setError('');
    try {
      await put('/providers/models', { basis: draft.basis, models: draft.models, agents: draft.agents, tier_routes: draft.tier_routes });
      await refresh(); setDraft(null); setReset(n => n + 1); setNotice('Model tiers saved for all books.');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const direct = tiers.filter(tier => !tierRoute(config, tier) && base(tier).provider !== 'offline');
  return <section className="card stack" aria-labelledby="tier-editor-title">
    <h3 id="tier-editor-title">Model tiers for all books</h3>
    <p className="muted">Choose a provider and model for each tier. A connection assigned to a specific task takes priority.</p>
    <fieldset className="stack tier-controls" disabled={busy}>
      <Field label="Apply to all tiers"><select className="select" value="" onChange={e => choose(tiers, e.target.value)}>
        <option value="" disabled>Choose a provider for all four tiers…</option>{modelOptions(profiles, defaultName)}
      </select></Field>
      {tiers.map(tier => {
        const binding = config.tier_routes?.[tier], route = tierRoute(config, tier);
        const profile = route && profiles.find(p => p.id === route.primary);
        const selected = binding?.primary ?? (binding === null ? 'base:' + base(tier).provider : 'inherit');
        return <div className="tier-row" role="group" aria-label={tier + ' tier'} key={tier}>
          <strong>{tier}</strong>
          <Field label="Provider"><select className="select" value={selected} onChange={e => choose([tier], e.target.value)}>
            {binding && !profile && <option value={binding.primary}>Unavailable connection</option>}
            {modelOptions(profiles, defaultName)}
          </select></Field>
          <Field label="Model">{profile && route
            ? <ConnectionModel key={profile.id + reset} label={tier + ' model'} profile={profile} catalog={catalogs[profile.id]} reload={reload} value={route.model}
                onChange={value => edit({ tier_routes: { ...config.tier_routes, [tier]: { ...route, model: value || undefined } } })} />
            : route ? <span>Unavailable connection</span> : <input className="input mono" value={base(tier).model} disabled={base(tier).provider === 'offline'}
                placeholder={base(tier).provider === 'codex' ? 'Account default' : 'Model ID'} onChange={e => editBase(tier, { model: e.target.value })} />}</Field>
        </div>;
      })}
      {direct.length > 0 && <details><summary>Advanced settings for direct providers</summary><div className="stack">{direct.map(tier => {
        const m = base(tier);
        return <fieldset key={tier} className="grid-2"><legend>{tier} · {builtIns[m.provider]}</legend>
          {m.provider !== 'codex' && <><Field label="Base URL"><input className="input mono" value={m.base_url ?? ''} onChange={e => editBase(tier, { base_url: e.target.value })} /></Field>
            <Field label="Key variable"><input className="input mono" value={m.api_key_env ?? ''} onChange={e => editBase(tier, { api_key_env: e.target.value })} /></Field>
            <Field label="USD per million input tokens"><input className="input" type="number" min="0" step="any" value={m.price_in ?? 0} onChange={e => editBase(tier, { price_in: Number(e.target.value) })} /></Field>
            <Field label="USD per million output tokens"><input className="input" type="number" min="0" step="any" value={m.price_out ?? 0} onChange={e => editBase(tier, { price_out: Number(e.target.value) })} /></Field></>}
          <Field label="Effort"><select className="select" value={m.effort ?? 'medium'} onChange={e => editBase(tier, { effort: e.target.value as ModelConfig['effort'] })}>
            {['low','medium','high','xhigh','max'].map(e => <option key={e}>{e}</option>)}</select></Field>
        </fieldset>;
      })}</div></details>}
      <details><summary>Which tier each agent uses</summary><div className="grid-3">{AgentName.options.map(agent => (
        <Field key={agent} label={agent}><select className="select" value={config.agents[agent] ?? DEFAULT_AGENT_TIERS[agent]}
          onChange={e => edit({ agents: { ...config.agents, [agent]: e.target.value as ModelTier } })}>
          {tiers.map(tier => <option key={tier}>{tier}</option>)}</select></Field>
      ))}</div></details>
      <div className="btn-row"><Button variant="primary" disabled={!draft} onClick={save}>Save model tiers</Button>
        {draft && <Button onClick={() => { setDraft(null); setReset(n => n + 1); setError(''); }}>Discard tier edits</Button>}</div>
    </fieldset>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
