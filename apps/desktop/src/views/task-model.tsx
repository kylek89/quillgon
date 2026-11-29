import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { TaskRoute } from '@quillgon/core';
import { DEFAULT_AGENT_TIERS, DEFAULT_MODELS, TASK_AGENTS, tierRoute } from '@quillgon/core/schemas';
import { ConnectionModel } from '../components/connection-model';
import { Button, Field } from '../components/ui';
import { ApiError, put } from '../lib/api';
import { useApp } from '../lib/app';
import { baseProviderLabels, useProviderSettings } from '../lib/provider-settings';

type Edit = { basis: string; value: TaskRoute | null };

export function TaskModel({ task, busy, setPending }: { task: 'direct' | 'diverge'; busy: boolean; setPending: (value: boolean) => void }) {
  const label = task === 'direct' ? 'Director' : 'Ideas';
  const menuId = task + '-model-menu';
  const { project, go } = useApp();
  const { settings, error: loadError, reload } = useProviderSettings();
  const [open, setOpen] = useState(false), [edit, setEdit] = useState<Edit | null>(null);
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const config = project!.modelSettings;
  const agent = TASK_AGENTS[task];
  const tier = config.agents[agent] ?? DEFAULT_AGENT_TIERS[agent];
  const inherited = tierRoute(config, tier), saved = config.provider_routes?.[task];
  const applied = saved ?? inherited, choice = edit ? edit.value : saved, route = choice ?? inherited;
  const find = (id?: string) => settings?.profiles.find(profile => profile.id === id);
  const profile = find(route?.primary), active = find(applied?.primary);
  const base = config.models[tier] ?? DEFAULT_MODELS[tier];
  const name = applied ? active?.name : baseProviderLabels[base.provider];
  const model = applied ? applied.model || active?.model : base.model;
  const description = [name ?? (settings ? 'Unavailable connection' : 'Loading…'), model || (name ? 'Account default' : '')].filter(Boolean).join(' · ');
  useEffect(() => { setPending(!!edit || saving); return () => setPending(false); }, [edit, saving, setPending]);

  useLayoutEffect(() => {
    const menu = panel.current, button = trigger.current;
    if (!open || !menu || !button) return;
    const position = () => {
      const rect = button.getBoundingClientRect(), gap = 8;
      const above = rect.top - gap * 2, below = window.innerHeight - rect.bottom - gap * 2;
      menu.style.maxHeight = Math.max(1, above, below) + 'px';
      menu.style.left = Math.max(gap, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - gap)) + 'px';
      menu.style.top = (above >= menu.offsetHeight || above >= below ? Math.max(gap, rect.top - menu.offsetHeight - gap) : rect.bottom + gap) + 'px';
    };
    position();
    (menu.querySelector('select') ?? menu).focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(menu); observer.observe(button);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
  }, [open]);

  function change(value: TaskRoute | null) {
    setError(''); setEdit({ basis: edit?.basis ?? config.basis, value });
  }
  function close() { panel.current?.hidePopover(); trigger.current?.focus({ preventScroll: true }); }
  async function apply() {
    if (!edit || saving) return;
    setSaving(true); setError('');
    try {
      await put('/providers/routes', { task, ...edit });
      await reload(); close();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) { setEdit(null); reload(); }
      setError((e as Error).message);
    } finally { setSaving(false); }
  }
  return <>
    <Button type="button" ref={trigger} popoverTarget={menuId} aria-haspopup="dialog" aria-expanded={open}
      title={label + ' model · ' + description} disabled={saving}>{task === 'diverge' ? 'Ideas model' : 'Model'} <ChevronDown size={14} aria-hidden="true" /></Button>
    <div popover="auto" ref={panel} id={menuId} className="director-model-menu" role="dialog" aria-labelledby={menuId + '-title'}
      tabIndex={-1} onToggle={e => {
        const visible = e.currentTarget.matches(':popover-open');
        setOpen(visible);
        if (!visible) { setEdit(null); setError(''); }
      }} onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      }}>
      {open && <fieldset className="stack" disabled={busy || saving}><legend id={menuId + '-title'}>{label} model</legend>
      {(loadError || error) && <p role="alert">{error || loadError}</p>}
      {settings && <>
        <Field label={label + ' provider'}><select className="select" value={choice?.primary ?? ''} onChange={e => {
          const id = e.target.value;
          change(id ? { primary: id, ...(route?.fallback && route.fallback !== id ? { fallback: route.fallback, fallback_model: route.fallback_model } : {}) } : null);
        }}>
          <option value="">Use {tier} tier · {inherited ? find(inherited.primary)?.name ?? 'Unavailable connection' : baseProviderLabels[base.provider]}</option>
          {choice && !find(choice.primary) && <option value={choice.primary}>Unavailable connection</option>}
          {settings.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></Field>
        {profile && route && <Field label="Model"><ConnectionModel key={profile.id} label={label + ' model'} profile={profile} catalog={settings.catalogs[profile.id]}
          value={route.model} reload={reload} onChange={value => change({ ...route, model: value || undefined })} /></Field>}
        {!route && <p>{[baseProviderLabels[base.provider], base.model].filter(Boolean).join(' · ')}</p>}
        {!settings.profiles.length && <Button onClick={() => { close(); go('settings','models'); }}>Add a provider in Settings</Button>}
        <p className="muted">{task === 'direct' ? 'Applies to Director Chat in all books.' : 'Applies to Show me ideas and More ideas in all books.'}</p>
        <div className="btn-row"><Button size="sm" variant="primary" disabled={!edit} onClick={apply}>Use for {label}</Button>
          <Button size="sm" onClick={close}>{edit ? 'Cancel' : 'Done'}</Button></div>
      </>}
      {loadError && <Button onClick={reload}>Retry loading providers</Button>}
      </fieldset>}
    </div>
  </>;
}
