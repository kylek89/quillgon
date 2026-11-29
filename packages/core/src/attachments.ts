import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { PassageCitation, preserveSource, savedSource, sourceFile } from './citations.js';
import { applyFileTransaction, atomicText, currentFile, type FileChange } from './file-transaction.js';
import { Id, ResearchLibrary } from './schemas/index.js';
import { paths } from './project.js';
import type { GraphStore } from './store.js';
import { fromYaml, hashValue, toYaml } from './util.js';
import { worldCatalog } from './world.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const subject = z.object({ kind: z.enum(['character','scene','thread','event','fact','location','world']), id: Id });
const version = z.object({ object: hash, filename: z.string(), format: z.string(), extraction: z.enum(['text','document','pdf','description']),
  at: z.iso.datetime(), citation: PassageCitation });
const attachment = z.object({ id: Id, subjects: z.array(subject), versions: z.array(version).min(1) });
const meta = (id: string) => 'sources/attachments/' + Id.parse(id) + '.json';
const json = (value: unknown) => JSON.stringify(value,null,2) + '\n';
const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const change = (dir: string, file: string, after: string): FileChange => ({ file,before: currentFile(dir,file),after });
type Attachment = z.infer<typeof attachment>;
type Subject = z.infer<typeof subject>;
function info(dir: string, id: string) {
  const txt = currentFile(dir,meta(id)); return txt ? attachment.parse(JSON.parse(txt)) : null;
}
export function attachmentList(store: GraphStore) {
  const folder = path.join(store.dir,'sources','attachments');
  return (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter(f => /^[a-z0-9-]+\.json$/.test(f)).map(f => {
    const a = info(store.dir,f.slice(0,-5))!;
    return { ...a, current: store.project.research.sources.some(s => s.id === a.id), basis: hashValue(a) };
  });
}
export function attachmentSubjects(store: GraphStore) {
  const p = store.project;
  return [...p.characters.values()].map(c => ({ kind: 'character', id: c.id,title: c.bio.name }))
    .concat([...p.scenes.values()].map(c => ({ kind: 'scene', id: c.id,title: c.card.title })),
      [...p.threads.values()].map(c => ({ kind: 'thread',id: c.id,title: c.title })),
      p.timeline.events.map(e => ({ kind: 'event',id: e.id,title: e.description })),
      p.factGlossary.facts.map(e => ({ kind: 'fact',id: e.id,title: e.statement })),
      p.locations.locations.map(e => ({ kind: 'location',id: e.id,title: e.name })),
      worldCatalog(store.dir).entries.map(e => ({ kind: 'world',id: e.id,title: e.title })));
}
export function searchAttachments(store: GraphStore, query: string) {
  const needle = query.trim().slice(0,500);
  if (!needle) return [];
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const pattern = new RegExp(escaped,'iu');
  return attachmentList(store).filter(a => a.current).flatMap(a => {
    const v = a.versions.at(-1)!, saved = savedSource(store.dir,v.citation);
    const match = pattern.exec(saved.passage);
    if (!match && !pattern.test(saved.title)) return [];
    const start = match?.index ?? 0,end = match ? start + match[0].length : Math.min(160,saved.passage.length);
    return [{ title: saved.title,citation: { ...v.citation,start,end },excerpt: saved.passage.slice(Math.max(0,start-60),end+60) }];
  });
}
function validateSubjects(store: GraphStore, subjects: Subject[]) {
  const valid = new Set(attachmentSubjects(store).map(s => s.kind + '/' + s.id));
  for (const s of subjects) if (!valid.has(s.kind + '/' + s.id)) throw new Error('Choose an existing subject in this book.');
  return [...new Map(subjects.map(s => [s.kind + '/' + s.id,s])).values()];
}
export function originalBytes(dir: string, id: string, index: number) {
  const v = info(dir,id)?.versions[index];
  if (!v) throw new Error('Unknown original source version.');
  const bytes = fs.readFileSync(path.join(dir,'sources','objects',v.object));
  if (digest(bytes) !== v.object) throw new Error('The original file failed verification.');
  return { bytes,filename: v.filename };
}
export async function importAttachment(store: GraphStore, data: { id?: string; basis?: string; title: string; filename: string; bytes: Uint8Array;
  text: string; format: string; extraction: z.infer<typeof version>['extraction']; subjects?: Subject[] }) {
  const id = data.id ? Id.parse(data.id) : 'up-' + randomUUID(), old = info(store.dir,id);
  if (data.id && (!old || data.basis !== hashValue(old))) throw new Error('The source changed before import. Reopen its versions.');
  const name = z.string().trim().min(1).max(240).parse(data.filename);
  if (name !== path.win32.basename(name) || /[\r\n\0]/.test(name)) throw new Error('Use the original filename without a directory.');
  const title = z.string().trim().min(1).max(250).parse(data.title), text = data.text.replace(/\r\n?/g,'\n');
  if (!text.trim() || Buffer.byteLength(text) > 2_000_000) throw new Error('Use up to 2 MB of searchable text or supply an image description.');
  const subjects = validateSubjects(store, z.array(subject).max(150).parse(data.subjects ?? old?.subjects ?? []));
  const object = digest(data.bytes), blob = path.join(store.dir,'sources','objects',object);
  if (fs.existsSync(blob)) { if (digest(fs.readFileSync(blob)) !== object) throw new Error('The original source object is damaged.'); }
  else atomicText(blob,data.bytes);
  const citation = preserveSource(store.dir,{ kind: 'material',key: id,file: sourceFile('material',id),title,passage: text });
  const v = version.parse({ object,filename: name,format: data.format,extraction: data.extraction,at: new Date().toISOString(),citation });
  const next: Attachment = { id,subjects,versions: [...(old?.versions ?? []),v] };
  const libraryFile = currentFile(store.dir,paths.research);
  const lib = libraryFile ? ResearchLibrary.parse(fromYaml(libraryFile)) : ResearchLibrary.parse({});
  const file = id + '.txt';
  const source = { id,title,file,kind: 'upload' as const, url: '',authors: [],publisher: '',published: '',retrieved: v.at.slice(0,10) };
  const files = [change(store.dir,meta(id),json(next)),change(store.dir,paths.upload(file),text),
    { file: paths.research,before: libraryFile,after: toYaml({ ...lib,sources: [...lib.sources.filter(s => s.id !== id),source] }) }];
  applyFileTransaction(store.dir,files);
  store.reload();
  await store.commit('Import original source · ' + title,{ files: [...files.map(c => c.file),'sources/objects/' + object,'sources/revisions/' + citation.revision + '.json'] });
  return { ...next,basis: hashValue(next) };
}
export async function linkAttachment(store: GraphStore, id: string, raw: unknown) {
  const data = z.object({ basis: z.string(),subjects: z.array(subject).max(150) }).parse(raw), old = info(store.dir,id);
  if (!old || hashValue(old) !== data.basis) throw new Error('The source changed. Reopen it before linking.');
  const next = { ...old,subjects: validateSubjects(store,data.subjects) };
  const file = meta(id); applyFileTransaction(store.dir,[change(store.dir,file,json(next))]);
  await store.commit('Update source subjects',{ files: [file] });
  return { ...next,basis: hashValue(next) };
}
const pinsFile = (chat: string) => 'sources/composers/' + Id.parse(chat) + '.json';
export function chatPins(store: GraphStore, chat: string) {
  const text = currentFile(store.dir,pinsFile(chat));
  const pins = text ? z.array(PassageCitation).parse(JSON.parse(text)) : [];
  return { pins,basis: hashValue(pins) };
}
export async function saveChatPins(store: GraphStore, chat: string, raw: unknown) {
  const { pins,basis } = z.object({ basis: z.string(),pins: z.array(PassageCitation).max(32) }).parse(raw);
  if (chatPins(store,chat).basis !== basis) throw new Error('The conversation pins changed. Reopen them.');
  for (const p of pins) savedSource(store.dir,p);
  const file = pinsFile(chat); applyFileTransaction(store.dir,[change(store.dir,file,json(pins))]);
  await store.commit('Set conversation source pins',{ files: [file] }); return chatPins(store,chat);
}

export function verifyAttachmentSources(store: GraphStore) {
  for (const a of attachmentList(store)) for (const [index,v] of a.versions.entries()) {
    originalBytes(store.dir,a.id,index); savedSource(store.dir,v.citation);
  }
  const dir = path.join(store.dir,'sources','composers');
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!/^[a-z0-9-]+\.json$/.test(name)) continue;
    for (const pin of chatPins(store,name.slice(0,-5)).pins) savedSource(store.dir,pin);
  }
  for (const e of store.project.research.evidence) if (e.citation) savedSource(store.dir,e.citation);
}
