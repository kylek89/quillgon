import { useState } from 'react';

/** Keep a working form across navigation until its saved source changes. */
export function useBookForm<T>(key: string, source: T) {
  const basis = JSON.stringify(source);
  const [edit, setEdit] = useState<{ basis: string; value: T } | null>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
  });
  function set(value: T) {
    const next = { basis, value };
    setEdit(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Retain the current form in memory. */ }
  }
  function clear() {
    setEdit(null);
    try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
  }
  return [edit?.basis === basis ? edit.value : source, set, clear] as const;
}
