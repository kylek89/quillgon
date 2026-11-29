import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { currentFile,applyFileTransaction } from './file-transaction.js';
import { readEdits,suggestRules,type EditRecord } from './style-learn.js';
import { preserveSource,sourceFile } from './citations.js';
import { PassageCitation } from './source-fields.js';
import { hashValue } from './util.js';
import type { GraphStore } from './store.js';

const task=z.enum(['book','draft','revision','director']);
const instruction=z.string().trim().min(1).max(400), topic=z.string().trim().min(1).max(120);
const rule=z.object({id:z.uuid(),topic,instruction,task,origin:z.enum(['author','edits']),source:PassageCitation,confidence:z.number().min(0).max(1),
  state:z.enum(['pending','active','rejected','retracted','superseded']),at:z.iso.datetime(),reviewBy:z.iso.date().nullable(),lastUsed:z.iso.datetime().nullable(),suggestion:z.string().nullable()});
const change=z.object({id:z.uuid(),at:z.iso.datetime(),action:z.string(),reason:z.string(),prior:z.uuid().nullable()});
const ledger=z.object({rules:z.array(rule).default([]),history:z.array(change).default([])});
const file='canon/procedures/instructions.json';
const read=(dir:string)=>ledger.parse(JSON.parse(currentFile(dir,file) ?? '{}'));
const encode=(x:unknown)=>JSON.stringify(x,null,2)+'\n';
const stale=(r:z.infer<typeof rule>,now:string)=>!!r.reviewBy && r.reviewBy<now.slice(0,10);
export function procedures(store:GraphStore,now=new Date().toISOString()) {
  const data=read(store.dir),inferred=suggestRules(readEdits(store),store.project.style.sheet).filter(s=>!data.rules.some(r=>r.suggestion===s.id));
  return {...data,rules:data.rules.map(r=>({...r,stale:stale(r,now)})),suggestions:inferred.map(s=>({id:s.id,title:s.title,evidence:s.evidence})),basis:hashValue(data.rules.map(({lastUsed:_used,...r})=>r))};
}
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('create'),topic,instruction,task,reviewBy:z.iso.date().nullable(),reason:z.string().trim().min(1).max(1000)}),
  z.object({action:z.literal('infer'),suggestion:z.string(),task,reviewBy:z.iso.date().nullable()}),
  z.object({action:z.literal('revise'),id:z.uuid(),topic,instruction,task,reviewBy:z.iso.date().nullable(),reason:z.string().trim().min(1).max(1000)}),
  z.object({action:z.enum(['accept','reject','retract','restore']),id:z.uuid(),reason:z.string().trim().min(1).max(1000),replace:z.array(z.uuid()).default([]),reviewBy:z.iso.date().nullable().optional()}),
]);
function supports(id:string,e:EditRecord) {
  if(id.startsWith('prefer:')) return e.substitutions.some(([a,b])=>'prefer:'+a+':'+b===id);
  if(id.startsWith('adverbs:'))return e.removed_adverbs.length>0;
  if(id.includes('dash'))return e.removed_dashes>0;
  return e.sentences_after>e.sentences_before;
}
export async function editProcedure(store:GraphStore,raw:unknown) {
  const c=command.parse(raw),before=currentFile(store.dir,file),data=read(store.dir),view=procedures(store);
  if(z.object({basis:z.string()}).parse(raw).basis!==view.basis)throw new Error('Preferences changed. Reopen the current versions.');
  const at=new Date().toISOString(),log=(id:string,action:string,reason:string,prior:string|null=null)=>data.history.push({id,action,reason,prior,at});
  if(c.action==='create'||c.action==='infer'||c.action==='revise') {
    const old=c.action==='revise' ? data.rules.find(r=>r.id===c.id) : null;
    if(c.action==='revise' && !old)throw new Error('Choose a saved instruction to revise.');
    let words:string,subject:string,evidence:string,confidence=1;
    if(c.action==='infer') {
      const suggestion=view.suggestions.find(s=>s.id===c.suggestion);if(!suggestion)throw new Error('This edit pattern is already reviewed or unavailable.');
      const examples=readEdits(store).filter(e=>supports(suggestion.id,e));
      if(!examples.length)throw new Error('The source edits are unavailable.');
      words=suggestion.title;subject=suggestion.id.split(':')[0]==='prefer' ? 'Word choice · '+suggestion.id.split(':')[1] : suggestion.id.split(':')[0];
      evidence=[suggestion.evidence,...examples.slice(-30).map(e=>JSON.stringify(e))].join('\n');confidence=examples.length/(examples.length+2);
    } else {words=c.instruction;subject=c.topic;evidence=c.reason+'\n'+words;}
    const id=randomUUID(),source=preserveSource(store.dir,{kind:'planning',key:id,file:sourceFile('planning',id),title:'Instruction evidence · '+subject,passage:evidence});
    data.rules.push({id,topic:subject,instruction:words,task:c.task,origin:c.action==='infer'?'edits':'author',source,confidence,state:'pending',at,reviewBy:c.reviewBy,lastUsed:null,suggestion:c.action==='infer'?c.suggestion:null});
    log(id,'proposed',c.action==='infer'?'Repeated author edits':c.reason,old?.id ?? null);
  } else {
    const r=data.rules.find(r=>r.id===c.id);if(!r)throw new Error('Unknown instruction.');
    if(c.action==='accept'||c.action==='restore') {
      if(c.action==='accept' && r.state!=='pending' || c.action==='restore' && ['active','pending'].includes(r.state)) throw new Error('Choose the available action for this version.');
      if(c.reviewBy!==undefined)r.reviewBy=c.reviewBy;
      if(stale(r,at))throw new Error('Set a new review date before restoring a stale instruction.');
      const overlap=(t:string)=>r.task==='book'||t==='book'||t===r.task;
      const prior=data.history.find(h=>h.id===r.id && h.action==='proposed')?.prior;
      const conflicts=data.rules.filter(o=>o.id!==r.id && o.state==='active' && (o.id===prior || o.topic.toLowerCase()===r.topic.toLowerCase() && overlap(o.task)));
      if(conflicts.some(o=>!c.replace.includes(o.id))) throw new Error('Review the active instruction that would be replaced: '+conflicts.map(o=>o.instruction).join(' / '));
      for(const o of conflicts){o.state='superseded';log(o.id,'superseded',c.reason,r.id);}
      for(const lane of ['draft','revision','director']) if((r.task==='book'||r.task===lane) && data.rules.filter(o=>o.state==='active'&&!stale(o,at)&&(o.task==='book'||o.task===lane)).length>=8)throw new Error('Retract an instruction before adding a ninth to this task.');
      r.state='active';
    } else {
      if(c.action==='reject' && r.state!=='pending' || c.action==='retract' && r.state!=='active')throw new Error('Choose the available action for this version.');
      r.state=c.action==='reject'?'rejected':'retracted';
    }
    log(r.id,c.action,c.reason);
  }
  applyFileTransaction(store.dir,[{file,before,after:encode(data)}]);await store.commit('Review author instructions',{files:[file]});return procedures(store);
}
export function useProcedures(store:GraphStore,lane:'draft'|'revision'|'director',now=new Date().toISOString()) {
  const before=currentFile(store.dir,file);if(!before)return [];
  const data=ledger.parse(JSON.parse(before)),active=data.rules.filter(r=>r.state==='active' && !stale(r,now) && (r.task==='book'||r.task===lane));
  if(active.length){for(const r of active)r.lastUsed=now;applyFileTransaction(store.dir,[{file,before,after:encode(data)}]);}
  return active.map(r=>({id:r.id,instruction:r.instruction}));
}
