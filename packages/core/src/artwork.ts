import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {Id} from './schemas/index.js';
import {currentFile,atomicText,applyFileTransaction} from './file-transaction.js';
import {hashValue} from './util.js';
import type {FileChange} from './file-transaction.js';
import {profileSceneOrder} from './character-profiles.js';
import {worldCatalog} from './world.js';
import type {Project} from './project.js';

const kind=z.enum(['cover','portrait','reference']);
const subject=z.object({kind:z.enum(['book','character','scene','world']),id:Id});
export const ArtworkBrief=z.object({asset:z.uuid().optional(),title:z.string().trim().min(1).max(200),kind,subject,scene:Id.optional(),brief:z.string().trim().min(1).max(4000)});
export type ArtworkBrief=z.infer<typeof ArtworkBrief>;
export const ArtworkReceipt=z.object({provider:z.string().min(1).max(100),model:z.string().min(1).max(180),route:z.string().trim().min(1).max(300),requestId:z.string().max(250).nullable(),
  prompt:z.string().min(1).max(32000),costUsd:z.number().finite().nonnegative().nullable(),usage:z.record(z.string(),z.number().finite().nonnegative()).default({})});
const version=z.object({id:z.uuid(),at:z.iso.datetime(),hash:z.string().regex(/^[a-f0-9]{64}$/),mime:z.enum(['image/png','image/jpeg','image/webp']),
  bytes:z.number().int().positive(),scene:Id.optional(),brief:z.string(),origin:z.enum(['imported','generated']),receipt:ArtworkReceipt.nullable()});
const asset=z.object({id:z.uuid(),title:z.string(),kind,subject,archived:z.boolean(),versions:z.array(version).min(1)});
const library=z.object({assets:z.array(asset).default([]),selections:z.record(z.string(),z.uuid()).default({})});
const file='canon/artwork/library.json',read=(dir:string)=>library.parse(JSON.parse(currentFile(dir,file) ?? '{}'));
const fingerprint=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const blob=(dir:string,h:string)=>path.join(dir,'assets','objects',version.shape.hash.parse(h));
const encode=(v:unknown)=>JSON.stringify(v,null,2)+'\n';
const slot=(v:ArtworkBrief|z.infer<typeof asset>)=>v.kind+'/'+v.subject.kind+'/'+v.subject.id;
export function artworkCatalog(dir:string) {
  const data=read(dir);return {...data,basis:hashValue(data),assets:data.assets.map(a=>({...a,versions:a.versions.map(v=>({...v,available:fs.existsSync(blob(dir,v.hash))}))}))};
}
export function artworkBytes(dir:string,versionId:string) {
  const id=z.uuid().parse(versionId),data=read(dir);
  for(const a of data.assets) {
    const v=a.versions.find(v=>v.id===id);if(!v)continue;
    if(!fs.existsSync(blob(dir,v.hash)))throw new Error('This archive contains the art brief and receipt. Restore an archive with artwork to open the image.');
    const bytes=fs.readFileSync(blob(dir,v.hash));if(fingerprint(bytes)!==v.hash)throw new Error('The saved artwork failed verification.');
    return {bytes,mime:v.mime,title:a.title,kind:a.kind};
  }
  throw new Error('Unknown artwork revision.');
}
export function characterPortrait(p:Project,id:string,scene?:string) {
  if(!p.characters.has(id))throw new Error('Choose a current character.');
  const data=read(p.dir),key='portrait/character/'+id;
  const order=profileSceneOrder(p),end=scene ? order.indexOf(scene) : -1;
  if(scene && end<0)throw new Error('Choose a scene in story order.');
  const stages=['opening',...order.slice(0,end+1)].reverse();
  for(const stage of stages){
    const revision=data.selections[key+'@'+stage];
    if(!revision)continue;
    const item=data.assets.find(a=>a.versions.some(v=>v.id===revision && fs.existsSync(blob(p.dir,v.hash))));
    if(item)return {id:revision,asset:item.id,title:item.title};
  }
  return null;
}
export function validateArtSubject(p:Project,b:ArtworkBrief) {
  const s=b.subject;
  if(b.kind==='cover' && s.kind!=='book' || b.kind==='portrait' && s.kind!=='character')throw new Error('Choose the book for a cover or a character for a portrait.');
  if(s.kind==='book' && s.id!=='book' || s.kind==='character' && !p.characters.has(s.id) || s.kind==='scene' && !p.scenes.has(s.id))throw new Error('Choose a current source entity.');
  if(s.kind==='world' && !worldCatalog(p.dir).entries.some(v=>v.id===s.id))throw new Error('Choose a current world material.');
  if(b.scene && !p.scenes.has(b.scene))throw new Error('Choose an existing scene for this version.');
  if(b.asset) {const a=read(p.dir).assets.find(a=>a.id===b.asset);if(!a || a.archived || slot(a)!==slot(b))throw new Error('Choose an active asset with the same subject and purpose.');}
}
export function storeArtwork(dir:string,b:ArtworkBrief,bytes:Buffer,received:z.infer<typeof ArtworkReceipt>|null,ids?:{asset:string;version:string;at?:string}) {
  if(!bytes.length || bytes.length>12*1024*1024)throw new Error('Choose artwork up to 12 MB.');
  const mime=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':bytes[0]===255 && bytes[1]===216 && bytes[2]===255?'image/jpeg':
    bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'?'image/webp':null;
  if(!mime || b.kind==='cover' && mime!=='image/png')throw new Error('Use a PNG cover, or a PNG, JPEG or WebP portrait or reference.');
  const before=currentFile(dir,file),data=read(dir),hash=fingerprint(bytes),dest=blob(dir,hash);
  if(fs.existsSync(dest)){if(fingerprint(fs.readFileSync(dest))!==hash)throw new Error('The artwork object is damaged.');}
  else atomicText(dest,bytes);
  const receipt=received && ArtworkReceipt.parse(received),v=version.parse({id:ids?.version ?? randomUUID(),at:ids?.at ?? new Date().toISOString(),hash,mime,bytes:bytes.length,scene:b.scene,brief:b.brief,origin:receipt?'generated':'imported',receipt});
  const id=b.asset ?? ids?.asset ?? randomUUID(),a=data.assets.find(a=>a.id===id);
  if(a){if(a.versions.some(old=>old.id===v.id))return {id,version:v.id};if(slot(a)!==slot(b))throw new Error('Artwork subject changed.');a.versions.push(v);}
  else data.assets.push(asset.parse({id,title:b.title,kind:b.kind,subject:b.subject,archived:false,versions:[v]}));
  applyFileTransaction(dir,[{file,before,after:encode(data)}]);return {id,version:v.id};
}
export function saveArtworkPublication(dir:string,publication:FileChange,cover:string|null) {
  const before=currentFile(dir,file),data=read(dir);
  const selection='cover/book/book',changes:FileChange[]=[publication];
  const registered=cover && data.assets.some(a=>a.kind==='cover' && a.versions.some(v=>v.id===cover));
  if(registered)data.selections[selection]=cover;
  else delete data.selections[selection];
  if(before && hashValue(read(dir))!==hashValue(data))changes.push({file,before,after:encode(data)});
  applyFileTransaction(dir,changes);
  return changes.map(c=>c.file);
}
export function editArtwork(dir:string,raw:unknown,selectCover?:(id:string)=>FileChange) {
  const c=z.discriminatedUnion('action',[
    z.object({action:z.literal('rename'),id:z.uuid(),title:ArtworkBrief.shape.title}),
    z.object({action:z.literal('archive'),id:z.uuid(),archived:z.boolean()}),
    z.object({action:z.literal('select'),id:z.uuid(),version:z.uuid()}),
  ]).parse(raw),before=currentFile(dir,file),data=read(dir);
  if(z.object({basis:z.string()}).parse(raw).basis!==hashValue(data))throw new Error('Artwork changed. Reopen the library before editing it.');
  const a=data.assets.find(a=>a.id===c.id);if(!a)throw new Error('Unknown artwork.');
  const related:FileChange[]=[];
  if(c.action==='rename')a.title=c.title;
  if(c.action==='archive')a.archived=c.archived;
  if(c.action==='select'){
    if(a.archived || !a.versions.some(v=>v.id===c.version))throw new Error('Choose a version of the active artwork.');
    artworkBytes(dir,c.version);data.selections[slot(a)]=c.version;
    if(a.kind==='portrait'){
      const from=a.versions.find(v=>v.id===c.version)!.scene ?? 'opening';
      data.selections[slot(a)+'@'+from]=c.version;
    }
    if(a.kind==='cover' && selectCover)related.push(selectCover(c.version));
  }
  applyFileTransaction(dir,[{file,before,after:encode(data)},...related]);return artworkCatalog(dir);
}
