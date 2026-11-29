import { useCallback, useEffect, useRef, useState } from 'react';
import type { DirectorWorkspace } from '@quillgon/core';
import { useApp, type Route } from '../lib/app';
import type { Snapshot } from '../lib/types';
import { nextStep, STAGES } from './dashboard';

const compact = (text: string | null | undefined, limit: number) => (text ?? '').trim().slice(0, limit);
const planningFields = 'textarea,input:not([type]),input[type=text],select';
const readableFields = new Set(['build','scene','characters','world','threads','edits','outline','research','revision','notebook','sessions','timeline','evidence','ripple','reader','reading','history','covers','find','share']);
type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const label = (el: Control) => el.labels?.[0]?.textContent || el.getAttribute('aria-label') || '';
const caption = (el: HTMLElement) => compact(el.innerText, 240);

function describe(root: HTMLElement, route: Route, project: Snapshot, focused: HTMLElement | null) {
  const view = route.view === 'director' ? 'dashboard' : route.view;
  const step = root.querySelector('[aria-current="step"] .step-name')?.textContent;
  const subpage = step || root.querySelector('button[aria-current="page"]')?.textContent || route.id;
  const title = compact([root.querySelector('h1')?.textContent || view, subpage].filter(Boolean).join(' · '), 250);
  const el = focused && root.contains(focused) ? focused : null;
  const field = el?.closest<Control>(planningFields);
  const question = compact(el?.closest<HTMLElement>('[data-director-question]')?.dataset.directorQuestion, 1200);
  const focus = compact(question || (field && label(field)) || el?.closest('fieldset')?.querySelector('legend')?.textContent || el?.getAttribute('aria-label') || (el?.matches('button,summary') ? el.innerText : ''), 800);
  const work: string[] = [];
  if (readableFields.has(view)) {
    if (field && !field.closest('[hidden]') && field.value) work.push(focus + '\n' + compact(field.value, 1600));
    for (const item of Array.from(root.querySelectorAll<HTMLElement>('[aria-selected="true"],button[aria-pressed="true"]')).slice(0,5)) {
      work.push(compact(item.getAttribute('aria-label') || item.innerText,240));
    }
    const selected = window.getSelection();
    if (selected?.anchorNode && root.contains(selected.anchorNode)) work.push(compact(selected.toString(), 1000));
    if (view === 'scene') work.push(compact(root.querySelector<HTMLElement>('.cm-content')?.innerText, 2200));
    if (view === 'build') {
      for (const control of Array.from(root.querySelectorAll<Control>(planningFields)).filter(c => !c.closest('[data-director-question]')).slice(0,10)) {
        if (control.value && label(control)) work.push(compact(label(control),120) + '\n' + compact(control.value,1800));
      }
      const groups = Array.from(root.querySelectorAll<HTMLElement>('[data-director-question]'));
      for (const group of groups.sort((a,b) => Number(b.contains(el)) - Number(a.contains(el)))) {
        const own = group.querySelector<HTMLTextAreaElement>('textarea');
        const chosen = own ? own.value : group.querySelector<HTMLInputElement>('input:checked')?.parentElement?.innerText;
        const opts = Array.from(group.querySelectorAll('label.intent-answer span')).slice(0,3).map(o => compact(o.textContent,160));
        work.push(compact(group.dataset.directorQuestion,400) + '\nChoices: ' + opts.join(' / ') + '\nAuthor answer: ' + (chosen || '(undecided)'));
      }
      if (!root.querySelector('[data-director-question]')) work.push(compact(root.querySelector<HTMLElement>('.page-inner')?.innerText, 2800));
    } else if (view !== 'scene') work.push(compact(el?.closest<HTMLElement>('article,fieldset,.card')?.innerText,1600), compact(root.innerText,2200));
  }
  const headings = Array.from(root.querySelectorAll('h2,h3,[aria-current="page"],[role="tab"][aria-selected="true"]')).slice(0,12).map(h => compact(h.textContent,120));
  if (!['settings','library'].includes(view)) work.push(headings.join(' · '));
  const pending = root.querySelector<HTMLElement>('[data-director-pending="true"] input');
  const localNext = root.querySelector<HTMLButtonElement>('[data-director-next]:not(:disabled)');
  const generate = root.querySelector<HTMLButtonElement>('[data-director-generate]:not(:disabled)');
  const stage = STAGES.findIndex(s => s.name === step), reached = STAGES.findIndex(s => s.id === project.book.stage);
  const passed = view === 'build' && stage >= 0 && stage < reached ? STAGES[stage+1] : undefined;
  const suggested = nextStep(project);
  const dest = passed ? {view:'build' as const,id:passed.id,label:'Continue to '+passed.name} : suggested;
  const elsewhere = dest.view !== view || (!!dest.id && dest.id !== (route.id || project.book.stage));
  const next = passed ? dest.label : pending ? 'Answer the next question' : localNext ? (localNext.dataset.directorNext || caption(localNext)) : elsewhere ? dest.label : '';
  const page: DirectorWorkspace = {view,id:view==='build' && stage>=0 ? STAGES[stage].id : route.id,title,focus,question:question || undefined,work:compact(work.filter(Boolean).join('\n\n'),7200),next:compact(next,250)};
  return {page, dest, pending:passed ? null : pending, localNext:passed ? null : localNext, generate};
}

export function useDirectorWorkspace() {
  const {project,route,go,setDirectorOpen} = useApp();
  const last = useRef<HTMLElement|null>(null);
  const [summary,setSummary] = useState({title:'',focus:'',question:'',next:'',generate:''});
  const read = useCallback(() => {
    const root = document.getElementById('main');
    return root && project ? describe(root,route,project,last.current) : null;
  },[route,project]);
  useEffect(() => {last.current=null;},[route,project?.dir]);
  useEffect(() => {
    const root=document.getElementById('main');
    if (!root) return;
    let frame = 0;
    const refresh=() => {
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(() => {
        const info=read(); if(!info)return;
        const {title,focus,next}=info.page, question=info.page.question ?? '', generate=info.generate ? caption(info.generate) : '';
        setSummary(s => s.title===title && s.focus===focus && s.question===question && s.next===next && s.generate===generate ? s : {title,focus,question,next,generate});
      });
    };
    const interact=(e:Event) => {if(e.target instanceof HTMLElement)last.current=e.target;refresh();};
    const events=['focusin','input','change','click','keyup'];
    events.forEach(e=>root.addEventListener(e,interact,true));
    const observer=new MutationObserver(refresh);
    observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-director-pending','disabled','aria-current','aria-selected']});
    refresh();
    return () => {cancelAnimationFrame(frame);observer.disconnect();events.forEach(e=>root.removeEventListener(e,interact,true));};
  },[read]);
  function advance() {
    const info=read();if(!info?.page.next)return;
    if (!window.matchMedia('(min-width: 1100px)').matches) setDirectorOpen(false);
    if(info.pending) {info.pending.focus();info.pending.scrollIntoView({block:'nearest'});}
    else if(info.localNext) info.localNext.click();
    else go(info.dest.view,info.dest.id);
  }
  return {summary,read,advance,generate:()=>read()?.generate?.click()};
}
