import { useState } from 'react';
import { Star } from 'lucide-react';
import type { PublicProfile } from '@quillgon/core';
import type { ModelCatalog } from '../lib/provider-settings';
import { put } from '../lib/api';
import { Button } from './ui';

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
