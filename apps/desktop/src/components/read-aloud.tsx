import { useEffect,useSyncExternalStore } from 'react';
import { post } from '../lib/api';
import { Button } from './ui';

type TextPart = {title:string;text:string};
type Input = Iterable<TextPart> | AsyncIterable<TextPart>;
interface Playback { state:'idle'|'loading'|'playing'|'paused'|'finished'|'error'; title:string; engine:string; message:string }
let state:Playback = {state:'idle',title:'',engine:'',message:''};
let generation=0, audio:HTMLAudioElement | null=null, url='', paused=false;
const listeners=new Set<() => void>();
function update(patch:Partial<Playback>) {state={...state,...patch};for(const notify of listeners) notify();}
const subscribe=(notify:() => void) => {listeners.add(notify);return () => {listeners.delete(notify);};};
function release() {
  if (audio) {audio.onended=null;audio.onerror=null;audio.pause();audio.removeAttribute('src');audio.load();audio=null;}
  if (url) {URL.revokeObjectURL(url);url='';}
}
function stop() {generation++;paused=false;release();update({state:'idle',engine:'',title:'',message:''});}
async function* chunks(input:Input) {
  for await (const part of input) {
    let rest=part.text.trim();
    while (rest) {
      const head=rest.slice(0,420);
      const punctuation=[...head.matchAll(/[.!?](?:\s|$)|\n/g)].at(-1)?.index;
      let end=rest.length<=420 ? rest.length : punctuation !== undefined && punctuation>=80 ? punctuation+1 : head.lastIndexOf(' ');
      if (end<1) end=head.length;
      yield {title:part.title,text:rest.slice(0,end)};rest=rest.slice(end).trimStart();
    }
  }
}
export function readAloud(input:Input) {
  stop();const id=generation, iter=chunks(input);
  update({state:'loading',message:'Preparing local voice…'});
  const fail=(e:Error) => {if (id===generation) {release();update({state:'error',message:e.message});}};
  async function next() {
    try {
      const part=await iter.next();if (id!==generation) return;
      release();
      if (part.done) {update({state:'finished',message:'Reading complete.'});return;}
      update({state:paused ? 'paused' : 'loading',title:part.value.title,message:'Preparing local voice…'});
      const result=await post<{engine:string;audio:string}>('/voice/read-aloud',{text:part.value.text});
      if (id!==generation) return;
      const waveform=Uint8Array.from(atob(result.audio),c => c.charCodeAt(0));
      url=URL.createObjectURL(new Blob([waveform],{type:'audio/wav'}));audio=new Audio(url);
      audio.onended=() => {void next();};audio.onerror=() => fail(new Error('The local audio could not play.'));
      update({engine:result.engine,message:'',state:paused ? 'paused' : 'playing'});
      if (!paused) await audio.play();
    } catch(e) {if (!(paused && e instanceof DOMException && e.name==='AbortError')) fail(e as Error);}
  }
  void next();
}
function toggle() {
  if (paused) {
    paused=false;update({state:audio ? 'playing' : 'loading'});
    const id=generation;audio?.play().catch(e => {if(id===generation) update({state:'error',message:e.message});});
  } else {paused=true;audio?.pause();update({state:'paused'});}
}
export function PlaybackControls() {
  const v=useSyncExternalStore(subscribe,() => state);
  useEffect(() => stop,[]);
  if(v.state==='idle') return null;
  const active=['loading','playing','paused'].includes(v.state);
  return <aside className="playback-bar" aria-label="Read aloud"><span aria-live="polite"><strong>{v.title || 'Read aloud'}</strong> · {v.state==='paused' ? 'Paused' : v.message || 'Playing'}{v.engine && ' · ' + v.engine}</span>
    {active && <Button size="sm" onClick={toggle}>{v.state==='paused' ? 'Resume reading' : 'Pause reading'}</Button>}
    <Button size="sm" onClick={stop}>{active ? 'Stop reading' : 'Dismiss playback'}</Button></aside>;
}
