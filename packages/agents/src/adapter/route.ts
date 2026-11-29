import { AsyncLocalStorage } from 'node:async_hooks';
import { ProviderProfiles, type TaskRoute } from '@quillgon/core';
const selected = new AsyncLocalStorage<{ task: string; route: TaskRoute }>();
export const onTaskRoute = <T>(task: string, route: TaskRoute, work: () => Promise<T>) => selected.run({ task, route }, work);
export const taskRoute = () => selected.getStore();
export function localConnection(id: string) {
  const device = new ProviderProfiles();
  try { return device.resolve(id); } finally { device.close(); }
}
