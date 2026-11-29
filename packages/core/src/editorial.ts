import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { approvedEdition,editionFingerprint,readApprovedRevision } from './edition.js';
import { pinCurrentSource,savedSource } from './citations.js';
import { PassageCitation } from './source-fields.js';
import { ProseMeta,Id,Chapter,type Book } from './schemas/index.js';
import { sceneNarration,type Project } from './project.js';
import { assessReader } from './quality/reader.js';
import { voiceReport } from './quality/voice.js';
import { mechanicalContinuity } from './quality/continuity.js';
import { mechanicalShape,planText } from './engine/critics.js';
import { obligationIssues } from './obligations.js';
import { currentFile,applyFileTransaction } from './file-transaction.js';
import { hashValue,canonical,sha } from './util.js';
import { editSource,proposeEdit,inspectEdit,listEdits } from './edit-review.js';
import type { Engine } from './engine/engine.js';
import type { GraphStore } from './store.js';

const category=z.enum(['reader','continuity','critique','voice','setup-payoff','tension','narration']);
const scope=z.object({kind:z.enum(['book','act','chapter','scene']),id:Id.nullable().default(null),edition:z.enum(['working','approved','outline'])});
const request=z.object({category,scope});
const anchor=z.object({scene:Id,title:z.string(),chapter:z.string(),act:z.string(),citation:PassageCitation});
const finding=z.object({id:z.uuid(),title:z.string(),detail:z.string(),source:anchor});
const schema=z.object({id:z.uuid(),at:z.iso.datetime(),category,scope,label:z.string(),edition:z.string().nullable(),sources:z.array(anchor),findings:z.array(finding),assessment:z.unknown()});
const history=z.object({at:z.iso.datetime(),finding:z.uuid(),state:z.enum(['open','intentional','deferred','resolved']),note:z.string().trim().min(1).max(3000)});
type Report=z.infer<typeof schema>;
type Anchor=z.infer<typeof anchor>;
type Scope=z.infer<typeof scope>;
const file=(id:string)=>'canon/editorial/reports/'+z.uuid().parse(id)+'.json';
const decisions=(id:string)=>'canon/editorial/decisions/'+z.uuid().parse(id)+'.json';
const digest=(r:Report)=>sha(canonical(r),64);
const encode=(v:unknown)=>JSON.stringify(v,null,2)+'\n';
function reportChange(r:Report) {
  const data=schema.parse(r);
  return {file:file(r.id),before:null,after:encode({checksum:digest(data),data})};
}
function report(dir:string,id:string) {
  const raw=JSON.parse(currentFile(dir,file(id)) ?? 'null');
  if (!raw || digest(raw.data)!==raw.checksum) throw new Error('The saved editorial report is missing or damaged.');
  return schema.parse(raw.data);
}
export function editorialCatalog(dir:string) {
  const folder=path.join(dir,'canon','editorial','reports');
  return (fs.existsSync(folder)?fs.readdirSync(folder):[]).filter(f=>/^[\da-f-]{36}\.json$/.test(f)).map(f=>{
    const r=report(dir,f.slice(0,-5));return {id:r.id,at:r.at,category:r.category,label:r.label,scope:r.scope,findings:r.findings.length};
  }).sort((a,b)=>b.at.localeCompare(a.at));
}
function scopedBook(store:GraphStore,s:Scope) {
  const p=store.project,edition=s.edition==='approved' ? approvedEdition(store.dir) : null;
  const rows=edition ? edition.chapters : p.structure.acts.flatMap(a=>a.chapters.map(ch=>({id:ch.id,title:ch.title,act:a.id,actTitle:a.title,scenes:ch.scenes})));
  const filtered=rows.map((c,i)=>({...c,n:i+1,scenes:c.scenes.filter(id=>s.kind==='book' || (s.kind==='scene' ? s.id===id : s.kind==='chapter' ? c.id===s.id : c.act===s.id))})).filter(c=>c.scenes.length);
  if (!filtered.length) throw new Error('This scope has no scenes in the selected edition.');
  const projected:Project={...p,scenes:new Map(),structure:{...p.structure,acts:[]}};
  if(edition) {projected.claims=[];projected.factGlossary={facts:[]};projected.obligations=new Map();projected.threads=new Map();projected.plotPoints=new Map();projected.characters=new Map();projected.timeline={...p.timeline,events:[]};}
  const sources:Anchor[]=[];
  for(const c of filtered) {
    let act=projected.structure.acts.find(a=>a.id===c.act);if(!act){act={id:c.act,title:c.actTitle,chapters:[]};projected.structure.acts.push(act);}
    const ch=Chapter.parse({id:c.id,title:c.title,scenes:[]});act.chapters.push(ch);
    for(const id of c.scenes) {
      const snap=edition && readApprovedRevision(store.dir,edition.accepted[id].revision),live=p.scenes.get(id);
      const item=snap ? {id,card:snap.card,prose:{meta:ProseMeta.parse({scene:id}),body:snap.passage},facts:null} : live;
      if(!item) continue;
      projected.scenes.set(id,item);ch.scenes.push(id);
      const citation=pinCurrentSource(store,edition ? 'approved' : s.edition==='outline' || !item.prose ? 'card':'scene',id);
      sources.push({scene:id,title:item.card.title,chapter:c.n+'. '+c.title,act:c.actTitle,citation});
    }
  }
  const first=sources[0];if(!first) throw new Error('The scenes could not be reopened.');
  const label=s.kind==='scene' ? first.title+' · '+first.chapter : s.kind==='chapter' ? first.chapter : s.kind==='act' ? first.act : 'Whole book';
  return {projected,sources,label,edition:edition ? editionFingerprint(edition):null};
}
function makeFinding(store:GraphStore,a:Anchor,title:string,detail:string,quote?:string) {
  const text=savedSource(store.dir,a.citation).passage,offset=quote ? text.indexOf(quote) : -1;
  return {id:randomUUID(),title,detail,source:{...a,citation:offset>=0 && quote ? {...a.citation,start:offset,end:offset+quote.length}:a.citation}};
}
export async function runEditorial(engine:Engine,raw:unknown,progress:(stage:string,detail?:string)=>void=()=>{}) {
  const req=request.parse(raw),store=engine.store,{projected:p,sources,label,edition}=scopedBook(store,req.scope);
  const r:Report={...req,id:randomUUID(),at:new Date().toISOString(),label,edition,sources,findings:[],assessment:null};
  const add=(scene:string,title:string,detail:string,quote?:string)=>{const a=sources.find(s=>s.scene===scene);if(a)r.findings.push(makeFinding(store,a,title,detail,quote));};
  if(req.category==='reader' || req.category==='tension') {
    const result=await assessReader(p,engine.agents,{mode:req.scope.edition==='outline'?'outline':'prose',progress});r.assessment=result;
    for(const v of result.confusions) add(v.scene,'Reader question',v.text);
    for(const v of result.boredom) for(const scene of v.scenes) add(scene,'Pacing','Low engagement from '+v.from+' through '+v.to+'.');
    for(const v of result.twists) if(v.verdict!=='good' && v.verdict!=='unknown') add(v.scene,'Twist · '+v.verdict,v.what);
    if(req.category==='tension') for(const e of result.engagement) add(e.scene,'Reader engagement '+e.engagement+'/5',e.title);
  } else if(req.category==='continuity') {
    const result=mechanicalContinuity(p);r.assessment=result;for(const v of result) add(v.scene,v.kind,v.message);
  } else if(req.category==='setup-payoff') {
    const result=obligationIssues(p);r.assessment=result;for(const v of result) add(v.scene,'Setup or payoff · '+v.obligation,v.message);
  } else if(req.category==='critique') {
    const judged=await engine.agents.critique({intent:p.intent,level:'book',plan:planText(p),characters:[...p.characters.values()].map(c=>({id:c.id,name:c.bio.name,want:c.bio.want,need:c.bio.need,arc:c.bio.arc}))});
    const result=[...mechanicalShape(p),...judged.findings];r.assessment={...judged,findings:result};
    for(const v of result) add(sources.find(s=>s.scene===v.where)?.scene ?? sources[0].scene,v.kind,v.evidence+' '+v.suggestion);
  } else if(req.category==='voice') {
    const result=voiceReport(p);r.assessment=result;
    for(const v of result.banned) add(v.scene,v.label,v.match,v.match);
    for(const v of result.repeated_phrases) for(const id of v.scenes) add(id,'Repeated phrase',v.phrase,v.phrase);
    for(const v of result.similar_voices) {const s=sources.find(e=>{const c=p.scenes.get(e.scene)!.card;return [c.pov,...c.characters].includes(v.a);});if(s)add(s.scene,'Similar dialogue',v.a+' and '+v.b+' use similar language.');}
  } else {
    for(const s of sources) {const n=sceneNarration(p.book,p.scenes.get(s.scene)!.card);add(s.scene,'Narration review',n.pov_mode+', '+n.tense+' tense.');}
  }
  applyFileTransaction(store.dir,[reportChange(r)]);await store.commit('Save editorial report · '+label,{files:[file(r.id)]});return {id:r.id};
}
export function narrationImpact(store:GraphStore,before:Book,after:Book) {
  if(before.tense===after.tense && before.pov_mode===after.pov_mode) return;
  const sources:Anchor[]=[],findings:Report['findings']=[];
  let ordinal=0;
  for(const a of store.project.structure.acts) for(const c of a.chapters) {
    ordinal++;
    for(const id of c.scenes) {
      const s=store.project.scenes.get(id);if(!s?.prose)continue;
      const old=sceneNarration(before,s.card),next=sceneNarration(after,s.card);
      if(old.tense===next.tense && old.pov_mode===next.pov_mode) continue;
      const ref={scene:id,title:s.card.title,chapter:ordinal+'. '+c.title,act:a.title,citation:pinCurrentSource(store,'scene',id)};
      sources.push(ref);findings.push(makeFinding(store,ref,'Narration changed',old.pov_mode+' / '+old.tense+' → '+next.pov_mode+' / '+next.tense));
    }
  }
  return reportChange({id:randomUUID(),at:new Date().toISOString(),scope:{kind:'book',edition:'working',id:null},category:'narration',label:'Book narration change',edition:null,sources,findings,assessment:{before:{pov_mode:before.pov_mode,tense:before.tense},after:{pov_mode:after.pov_mode,tense:after.tense}}});
}
export function inspectEditorial(store:GraphStore,id:string) {
  const r=report(store.dir,id),raw=currentFile(store.dir,decisions(id)),log=z.array(history).parse(JSON.parse(raw ?? '[]'));
  const proposals=listEdits(store).filter(v=>v.origin==='report').map(v=>inspectEdit(store,v.id)).filter(v=>v.receipts.source?.startsWith(id+'/'));
  return {...r,log,basis:hashValue(log),proposals:proposals.map(v=>({id:v.id,finding:v.receipts.source!.split('/')[1],states:v.groups.map(g=>g.decision?.state ?? 'pending')}))};
}
export async function findingAction(store:GraphStore,id:string,fid:string,raw:unknown) {
  const r=inspectEditorial(store,id),f=r.findings.find(f=>f.id===fid);if(!f)throw new Error('Unknown report finding.');
  const action=z.object({state:z.enum(['open','intentional','deferred','resolved','propose']),note:z.string().trim().min(1).max(3000),basis:z.string(),original:z.string().optional(),replacement:z.string().optional()}).parse(raw);
  if(r.basis!==action.basis) throw new Error('This finding was reviewed again. Reopen its history.');
  if(action.state==='propose') {
    const s=editSource(store,f.source.scene),assessed=savedSource(store.dir,f.source.citation).passage;
    if(f.source.citation.kind==='card') {if(!action.original)throw new Error('Choose words from the current draft for this outline correction.');}
    else if(s.passage!==assessed) throw new Error('The assessed prose differs from the current draft. Rerun the scope before proposing this change.');
    const original=action.original ?? '',start=s.passage.indexOf(original);
    if(!original || start<0 || s.passage.indexOf(original,start+1)>=0 || action.replacement===undefined) throw new Error('Choose unique exact words in the draft and supply the replacement.');
    const proposal=await proposeEdit(store,{origin:'report',title:f.title,receipts:{source:id+'/'+fid},groups:[{title:f.title,changes:[{...s,start,end:start+original.length,original,replacement:action.replacement,reason:action.note}]}]});
    return {proposal:proposal.id};
  }
  const rel=decisions(id),before=currentFile(store.dir,rel);
  applyFileTransaction(store.dir,[{file:rel,before,after:encode([...r.log,history.parse({at:new Date().toISOString(),finding:fid,state:action.state,note:action.note})])}]);
  await store.commit('Review editorial finding',{files:[rel]});return {proposal:null};
}
export function editorialText(dir:string,id:string) {
  const r=report(dir,id),passage=[r.label,r.category,...r.findings.map(f=>f.title+' · '+f.detail)].join('\n');
  return {title:r.label+' · '+r.category,passage};
}
