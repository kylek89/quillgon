import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import type { RippleData } from './engine/ripple.js';
import { loadProject,sceneOrder,type Project } from './project.js';
import { collectRefs,collectFacts } from './refs.js';
import { approvedEdition } from './edition.js';
import { canonical,sha } from './util.js';
import { atomicText } from './file-transaction.js';

const idSchema=z.string().max(100).regex(/^[a-zA-Z0-9-]+$/), hashSchema=z.string().regex(/^[0-9a-f]{64}$/);
const folder=(dir:string) => path.join(dir,'history','ripples');
const auditPath=(dir:string,id:string) => path.join(folder(dir),'records',idSchema.parse(id)+'.json');
const hash=(v:unknown) => sha(canonical(v),64);
function object(dir:string,value:unknown) {
  const key=hash(value),file=path.join(folder(dir),'objects',key+'.json');
  if (!fs.existsSync(file)) atomicText(file,JSON.stringify(value)+'\n');
  return key;
}
function readObject<T>(dir:string,id:string):T {
  const raw=JSON.parse(fs.readFileSync(path.join(folder(dir),'objects',hashSchema.parse(id)+'.json'),'utf8'));
  if (hash(raw)!==id) throw new Error('The historical ripple record failed its integrity check.');
  return raw;
}
function snapshot(dir:string,p:Project) {
  const accepted=approvedEdition(p.dir).accepted;
  const scenes=[...p.scenes.values()].map(s => ({id:s.id,title:s.card.title,approved:accepted[s.id]?.revision ?? null,
    saved:object(dir,{card:s.card,passage:s.prose?.body ?? ''})}));
  return {order:sceneOrder(p),refs:collectRefs(p),facts:collectFacts(p),claims:p.claims ?? [],scenes};
}
type Snapshot=ReturnType<typeof snapshot>;
type Event={at:string;action:string;note:string;scene:string | null;graph:string | null;commit:string | null;ref:string | null;state:string};
export interface RippleAudit { data:RippleData;events:Event[];initial:string | null }
export function rippleAudit(dir:string,id:string):RippleAudit | null {
  const file=auditPath(dir,id);
  if (!fs.existsSync(file)) return null;
  const {checksum,data}=JSON.parse(fs.readFileSync(file,'utf8'));
  if (hash(data)!==checksum || data.data.id!==id) throw new Error('The ripple history failed its integrity check.');
  return data;
}
export function savedRipples(dir:string) {
  const base=path.join(folder(dir),'records');
  return (fs.existsSync(base)?fs.readdirSync(base):[]).filter(f=>/^[\w-]+\.json$/.test(f)).map(f=>rippleAudit(dir,f.slice(0,-5))!.data);
}
// Read only manuscript blobs from the original commit. A private index or checkout of the author's branch is unnecessary.
export function snapshotBefore(dir:string,commit:string | null) {
  if (!commit || !/^[0-9a-f]{40,64}$/.test(commit)) return null;
  let list:string;
  try {list=execFileSync('git',['ls-tree','-r','-z',commit+'^'],{cwd:dir,encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});}
  catch {return null;}
  const files=list.split('\0').flatMap(line=>{
    const m=/^100(?:644|755) blob ([0-9a-f]+)\t([\w./-]+)$/.exec(line);
    if (!m || m[2].split('/').some(p=>!p || p.startsWith('.')) || !/^(?:[\w-]+\.(?:md|yaml)|(?:characters|scenes|threads|plot-points|obligations|canon)\/[\w/-]+\.(?:yaml|md)|edition\/approved\.json)$/.test(m[2])) return [];
    return [{id:m[1],file:m[2]}];
  });
  if (!files.some(f=>f.file==='book.yaml')) return null;
  const buf=execFileSync('git',['cat-file','--batch'],{cwd:dir,input:files.map(f=>f.id).join('\n')+'\n',maxBuffer:128*1024*1024});
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'qg-graph-'));
  try {
    let off=0;
    for(const f of files) {
      const nl=buf.indexOf(10,off),parts=buf.toString('ascii',off,nl).split(' '),size=Number(parts[2]);
      if (parts[0]!==f.id || parts[1]!=='blob' || !Number.isSafeInteger(size) || size<0 || nl+size+1>buf.length) throw new Error('Could not read the original graph.');
      const dest=path.join(tmp,...f.file.split('/'));fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.writeFileSync(dest,buf.subarray(nl+1,nl+1+size));off=nl+size+2;
    }
    return object(dir,snapshot(dir,loadProject(tmp).project));
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
}
export interface AuditAction {action:string;note?:string;scene?:string;commit?:string | null;ref?:string | null;capture?:boolean;initial?:string | null}
export function recordRipple(p:Project,data:RippleData,action?:AuditAction) {
  const prior=rippleAudit(p.dir,data.id);
  if (!action && !prior) return; // Older local transactions have no reconstruction of their starting graph.
  const audit:RippleAudit=prior ?? {data,initial:action?.initial ?? null,events:[]};
  if (action) {
    const graph=action.capture ? object(p.dir,snapshot(p.dir,p)) : audit.events.at(-1)?.graph ?? null;
    audit.events.push({at:new Date().toISOString(),action:action.action,note:action.note ?? '',scene:action.scene ?? null,graph,commit:action.commit ?? null,ref:action.ref ?? null,state:data.state});
  }
  audit.data=data;
  atomicText(auditPath(p.dir,data.id),JSON.stringify({checksum:hash(audit),data:audit})+'\n');
}
export function readRippleTrace(dir:string,id:string,ordinal?:number,scene?:string) {
  const audit=rippleAudit(dir,id);if (!audit) return null;
  const n=ordinal===undefined ? audit.events.length-1 : z.number().int().min(-1).max(audit.events.length-1).parse(ordinal);
  const graph=n===-1 ? audit.initial : audit.events[n].graph;
  const current=graph ? readObject<Snapshot>(dir,graph) : null;
  const previous=n<1 ? audit.initial : audit.events.slice(0,n).reverse().find(e=>e.graph && e.graph!==graph)?.graph ?? audit.initial;
  const old=previous ? readObject<Snapshot>(dir,previous) : null;
  const diff=(a:Snapshot,b:Snapshot) => {const keys=new Set(b.refs.map(r=>canonical(r)));return a.refs.filter(r=>!keys.has(canonical(r)));};
  const s=current?.scenes.find(s=>s.id===scene);
  return {id,description:audit.data.description,initial:audit.initial,events:audit.events,ordinal:n,snapshot:current,
    added:current && old ? diff(current,old):[],removed:current && old ? diff(old,current):[],
    passage:s ? readObject<{passage:string}>(dir,s.saved).passage : null};
}
export function historyRippleChange(p:Project,ref:string,commit:string | null) {
  for(const d of savedRipples(p.dir)) {
    const audit=rippleAudit(p.dir,d.id)!;
    const original=audit.events.find(e=>e.commit===ref) ?? (d.originCommit===ref || d.rounds.some(r=>r.commit===ref) ? {action:'applied'} : null);
    if (original) recordRipple(p,d,{action:original.action==='undo' ? 'restore':'undo',commit,ref,capture:true});
  }
}
