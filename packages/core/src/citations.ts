import { editorialText } from './editorial.js';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readApprovedRevision, approvedEdition } from './edition.js';
import { draftRevision, sceneIdentity } from './scene-versions.js';
import { atomicText } from './file-transaction.js';
import type { GraphStore } from './store.js';
import { canonical, sha } from './util.js';
import { PassageCitation, SourceKind, SourceKey as sourceKey } from './source-fields.js';
import { worldText } from './world.js';
export { PassageCitation, SourceKind } from './source-fields.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const record = z.object({ kind: SourceKind, key: sourceKey, file: z.uuid(), title: z.string().max(1000), passage: z.string().max(8_000_000) });
export type SourceText = z.infer<typeof record>;
const objectPath = (dir: string, rev: string) => path.join(dir,'sources','revisions',hash.parse(rev) + '.json');
const checksum = (data: unknown) => sha(canonical(data),64);
const normal = (text: string) => text.replace(/\r\n/g,'\n');

/** Book-local logical identity for records that predate per-file UUIDs. */
export function sourceFile(kind: SourceText['kind'], key: string) {
  const hex = sha('quillgon/source/v1/' + kind + '/' + sourceKey.parse(key),32);
  return [hex.slice(0,8),hex.slice(8,12),'8' + hex.slice(13,16),'8' + hex.slice(17,20),hex.slice(20)].join('-');
}
function span(passage: string, start: number, end: number) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || end > passage.length) throw new Error('The citation lies outside this revision.');
}
export function preserveSource(dir: string, data: SourceText, start = 0, end?: number): PassageCitation {
  const s = record.parse({ ...data, passage: normal(data.passage) }), stop = end ?? s.passage.length;
  span(s.passage,start,stop);
  const revision = checksum(s), file = objectPath(dir,revision);
  if (fs.existsSync(file)) {
    if (checksum(JSON.parse(fs.readFileSync(file,'utf8'))) !== revision) throw new Error('The cited source failed its integrity check.');
  } else atomicText(file,JSON.stringify(s) + '\n');
  return { kind: s.kind,key: s.key,file: s.file,revision,storage: 'source',start,end: stop };
}
export function savedSource(dir: string, ref: PassageCitation): SourceText {
  const c = PassageCitation.parse(ref);
  let source: SourceText;
  if (c.storage === 'draft' && c.kind === 'scene') {
    const s = draftRevision(dir,c.file,c.revision);
    source = { kind: c.kind,key: c.key,file: s.file,title: s.title,passage: s.passage };
  } else if (c.storage === 'approved' && c.kind === 'approved') {
    const s = readApprovedRevision(dir,c.revision);
    if (s.scene !== c.key) throw new Error('This approval belongs to a different scene.');
    source = { kind: c.kind,key: s.scene,file: c.file,title: s.card.title,passage: s.passage };
  } else if (c.storage === 'call' && c.kind === 'call') {
    const match = /^([a-z][a-z0-9-]{0,99}):(\d{1,7})$/.exec(c.key);
    if (!match || c.file !== sourceFile('call',c.key)) throw new Error('Invalid call source.');
    const folder = path.join(dir,'runs','jobs',match[1],'calls');
    const prefix = match[2].padStart(6,'0') + '-';
    const name = fs.readdirSync(folder).find(f => f.startsWith(prefix) && /^[\da-f-]+\.json$/.test(f));
    if (!name) throw new Error('The recorded call is unavailable.');
    const body = JSON.parse(fs.readFileSync(path.join(folder,name),'utf8'));
    if (checksum(body.request ?? null) !== c.revision) throw new Error('The recorded call failed its integrity check.');
    source = { kind: 'call',key: c.key,file: c.file,title: 'Call ' + match[2] + ' · ' + body.agent,passage: JSON.stringify(body.request ?? null,null,2) };
  } else if (c.storage === 'source') {
    const raw: unknown = JSON.parse(fs.readFileSync(objectPath(dir,c.revision),'utf8'));
    if (checksum(raw) !== c.revision) throw new Error('The cited source failed its integrity check.');
    source = record.parse(raw);
    if (source.file !== c.file || source.kind !== c.kind || source.key !== c.key) throw new Error('The citation refers to a different source.');
  } else throw new Error('The source format differs from the citation.');
  span(source.passage,c.start,c.end);
  return source;
}
export function currentSource(store: GraphStore, kind: SourceText['kind'], key: string): SourceText | null {
  sourceKey.parse(key);
  const p = store.project;
  function pack(title: string, passage: string, file = sourceFile(kind,key)): SourceText { return { kind,key,file,title,passage: normal(passage) }; }
  const scene = p.scenes.get(key);
  if(kind==='report' && z.uuid().safeParse(key).success && fs.existsSync(path.join(store.dir,'canon','editorial','reports',key+'.json'))) {
    const s=editorialText(store.dir,key);return pack(s.title,s.passage);
  }
  if (kind === 'world') { const s = worldText(store.dir,key); return s ? pack(s.title,s.passage) : null; }
  if ((kind === 'scene' || kind === 'approved' || kind === 'card') && scene) {
    const file = sceneIdentity(store.dir,key)?.file ?? sourceFile('scene',key);
    return kind === 'card' ? pack(scene.card.title,JSON.stringify(scene.card,null,2),sourceFile('card',file)) :
      scene.prose ? pack(scene.card.title,scene.prose.body,file) : null;
  }
  if (kind === 'character') { const c = p.characters.get(key); if (c) return pack(c.bio.name,JSON.stringify({ bio: c.bio,voice: c.voice,development: c.development },null,2)); }
  if (kind === 'fact') { const f = p.factGlossary.facts.find(f => f.id === key) ?? p.claims?.find(c => c.id === key); if (f) return pack('Fact · ' + key,JSON.stringify(f,null,2)); }
  if (kind === 'event') { const e = p.timeline.events.find(e => e.id === key); if (e) return pack(e.description,JSON.stringify(e,null,2)); }
  if (kind === 'report' && /^[\w.-]+\.(?:md|json|txt|yaml)$/.test(key) && store.listReports().includes(key)) {
    if (fs.lstatSync(path.join(store.dir,'reports',key)).isFile()) return pack(key,store.readReport(key) ?? '');
  }
  if (kind === 'material') {
    const s = p.research.sources.find(s => s.id === key);
    if (s) return pack(s.title,s.kind === 'upload' ? store.readUpload(s.file) ?? '' : JSON.stringify(s,null,2));
  }
  if (kind === 'planning') {
    if (key === 'intent') return pack('Book intent',JSON.stringify(p.intent,null,2));
    if (key === 'outline') return pack('Manuscript outline',JSON.stringify(p.structure,null,2));
    if (key === 'board') {
      const { seed, trope_preferences, cliches, ...rest } = p.idea;
      return pack('Idea board', JSON.stringify({ seed, trope_preferences, suggestions_for_review: cliches, ...rest }, null, 2));
    }
  }
  return null;
}
export function pinCurrentSource(store: GraphStore, kind: SourceText['kind'], key: string, start = 0, end?: number): PassageCitation {
  if (kind === 'card') store.ensureSceneVersion(key);
  if (kind === 'scene') {
    const id = store.ensureSceneVersion(key), s = draftRevision(store.dir,id.file,id.working);
    const stop = end ?? s.passage.length; span(s.passage,start,stop);
    return { kind,key,file: id.file,revision: id.working,storage: 'draft',start,end: stop };
  }
  if (kind === 'approved') {
    const entry = approvedEdition(store.dir).accepted[key];
    if (!entry) throw new Error('The scene has no approved revision.');
    const s = readApprovedRevision(store.dir,entry.revision), stop = end ?? s.passage.length;
    span(s.passage,start,stop);
    return { kind,key,file: entry.file ?? sourceFile('scene',key),revision: entry.revision,storage: 'approved',start,end: stop };
  }
  const source = currentSource(store,kind,key);
  if (!source) throw new Error('The source is unavailable.');
  return preserveSource(store.dir,source,start,end);
}
export function readCitation(store: GraphStore, ref: PassageCitation, live = false) {
  const c = PassageCitation.parse(ref), saved = savedSource(store.dir,c);
  let current = currentSource(store,c.kind,c.key);
  if (current?.file !== c.file && ['scene','card','approved'].includes(c.kind)) {
    for (const id of store.project.scenes.keys()) {
      const file = sceneIdentity(store.dir,id)?.file;
      if (file && (c.kind === 'card' ? sourceFile('card',file) : file) === c.file) { current = currentSource(store,c.kind,id); break; }
    }
  }
  const present = current?.file === c.file ? current : null;
  const state = c.kind === 'call' ? 'recorded' : !present ? 'removed' :
    present.title !== saved.title || present.passage !== saved.passage ? 'changed' : 'current';
  if (live && !present) throw new Error('The current source is unavailable.');
  return { title: live ? present!.title : saved.title, passage: live ? present!.passage : saved.passage, revision: c.revision,
    start: live ? 0 : c.start,end: live ? 0 : c.end,state,live,quote: saved.passage.slice(c.start,c.end) };
}
