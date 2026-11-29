import { useState } from 'react';

export function remembered<T>(key: string,fallback: T): T {
  const record = history.state?.quillgon;
  return record?.hash === location.hash && Object.hasOwn(record,key) ? record[key] as T : fallback;
}
export function remember(key: string,value: unknown) {
  const old = history.state?.quillgon, state = old?.hash === location.hash ? old : {};
  history.replaceState({ ...history.state,quillgon: { ...state,hash: location.hash,[key]: value } },'');
}
export function useNavigationValue<T>(key: string,initial: T): [T,(value: T) => void] {
  const [value,setValue] = useState(() => remembered(key,initial));
  return [value,(next: T) => { remember(key,next);setValue(next); }];
}
export function saveOrigin() {
  const active = document.activeElement as HTMLElement | null;
  const focus = active?.getAttribute('data-return-focus') || active?.id || '';
  const port = document.querySelector<HTMLElement>('.page') ?? document.querySelector<HTMLElement>('.main');
  remember('origin',{ focus,scroll: port?.scrollTop ?? 0 });
}
export function restoreOrigin() {
  const origin = remembered<{ focus: string;scroll: number } | null>('origin',null);
  if (!origin) return;
  let working = true;
  const stop = () => { working = false; observer.disconnect();clearTimeout(timer);document.removeEventListener('pointerdown',stop,true);document.removeEventListener('keydown',stop,true); };
  const apply = () => {
    if (!working) return;
    const focus = origin.focus && (document.getElementById(origin.focus) ?? document.querySelector<HTMLElement>('[data-return-focus="' + CSS.escape(origin.focus) + '"]'));
    if (origin.focus && !focus) return;
    if (focus) focus.focus({ preventScroll: true });
    const port = document.querySelector<HTMLElement>('.page') ?? document.querySelector<HTMLElement>('.main');
    if (port) port.scrollTop = origin.scroll;
    stop();
  };
  const observer = new MutationObserver(apply), timer = setTimeout(stop,8000);
  observer.observe(document.body,{ childList: true,subtree: true,attributes: true,attributeFilter: ['data-return-focus'] });
  document.addEventListener('pointerdown',stop,true);document.addEventListener('keydown',stop,true);
  requestAnimationFrame(apply);return stop;
}
