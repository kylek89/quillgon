import { useCallback, useEffect, useState } from 'react';
import type { ModelConfig, PublicProfile, TaskRoute } from '@quillgon/core';
import { get } from './api';
import { useApp } from './app';

export const baseProviderLabels: Record<ModelConfig['provider'], string> = {
  openai: 'OpenAI API', codex: 'Codex subscription', anthropic: 'Anthropic', 'openai-compatible': 'Custom endpoint', offline: 'Offline',
};

export type ModelCatalog = { models: string[]; favorites: string[] };
export type ModelCatalogs = Record<string, ModelCatalog>;
export interface ProviderSettingsData {
  profiles: PublicProfile[]; catalogs: ModelCatalogs;
  shared: boolean; basis: string; tasks: string[]; assigned: Record<string, TaskRoute>;
}

const changed = 'quillgon:providers-changed';

export function useProviderSettings() {
  const { project, refresh } = useApp();
  const [settings, setSettings] = useState<ProviderSettingsData | null>(null);
  const [version, setVersion] = useState(0), [error, setError] = useState('');
  const reload = useCallback(async () => { window.dispatchEvent(new Event(changed)); await refresh(); }, [refresh]);
  useEffect(() => {
    const invalidate = () => setVersion(n => n + 1);
    window.addEventListener(changed, invalidate);
    return () => window.removeEventListener(changed, invalidate);
  }, []);
  useEffect(() => {
    let live = true;
    get<ProviderSettingsData>('/providers').then(result => {
      if (live) { setSettings(result); setError(''); }
    }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [project?.dir, project?.modelSettings.basis, version]);
  return { settings, error, reload, version };
}
