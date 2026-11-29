import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Id } from './schemas/index.js';
import { currentFile,applyFileTransaction } from './file-transaction.js';
import { storyChronology } from './chronology.js';
import { hashValue,slugify } from './util.js';
import type { GraphStore } from './store.js';

const label = z.string().trim().min(1).max(180);
const field = z.object({ key: Id,label,kind: z.enum(['text','number','boolean','choice']),required: z.boolean().default(false),choices: z.array(label).max(60).default([]) });
const typeSchema = z.object({ id: Id,title: label,fields: z.array(field).max(40),sidebar: z.boolean().default(false) });
const relation = z.object({ label,kind: z.enum(['world','character','scene','location','thread','material']),id: Id });
const entry = z.object({ id: Id,type: Id,title: label,aliases: z.array(label).max(40).default([]),
  values: z.record(Id,z.union([z.string().max(12000),z.number().finite(),z.boolean()])),relations: z.array(relation).max(80).default([]),
  effective: Id.nullable().default(null),disclosed: Id.nullable().default(null) });
const nav = z.object({ id: z.uuid(),type: Id,sidebar: z.boolean(),before: z.boolean(),reason: z.string().trim().min(1).max(1000),origin: z.enum(['author','director']),
  state: z.enum(['pending','accepted','rejected']),at: z.iso.datetime() });
const catalog = z.object({ types: z.array(typeSchema).default([]),entries: z.array(entry).default([]),navigation: z.array(nav).default([]) });
export type WorldType = z.infer<typeof typeSchema>;
export type WorldEntry = z.infer<typeof entry>;
const file = 'canon/world/catalog.json';
export function worldCatalog(dir: string) {
  const raw = currentFile(dir,file), data = catalog.parse(raw ? JSON.parse(raw) : {});
  return { ...data,basis: hashValue(data) };
}
export function proposedCollection(dir: string,title: string,reason: string) {
  const before = currentFile(dir,file), data = catalog.parse(before ? JSON.parse(before) : {});
  const id = slugify(title);
  if (data.types.some(t => t.id === id)) throw new Error('A collection already uses that name.');
  data.types.push({ id,title,fields: [{ key: 'notes',label: 'Notes',kind: 'text',required: false,choices: [] }],sidebar: false });
  data.navigation.push({ id: randomUUID(),type: id,sidebar: true,before: false,origin: 'director',reason,state: 'pending',at: new Date().toISOString() });
  return { file,before,after: JSON.stringify(data,null,2) + '\n' };
}
function validateValues(t: WorldType,v: WorldEntry['values']) {
  if (Object.keys(v).some(k => !t.fields.some(f => f.key === k))) throw new Error('The entry contains a field outside its type.');
  for (const f of t.fields) {
    const value = v[f.key];
    if (value === undefined || value === '') { if (f.required) throw new Error(f.label + ' is required.'); continue; }
    if (f.kind === 'choice' ? !f.choices.includes(String(value)) || typeof value !== 'string' : typeof value !== (f.kind === 'text' ? 'string' : f.kind))
      throw new Error('Check the value of ' + f.label + '.');
  }
}
const actions = z.discriminatedUnion('action',[
  z.object({ action: z.literal('type'),type: typeSchema.omit({ sidebar: true }) }),
  z.object({ action: z.literal('entry'),entry }),
  z.object({ action: z.literal('propose-navigation'),type: Id,sidebar: z.boolean(),reason: nav.shape.reason,origin: nav.shape.origin.default('author') }),
  z.object({ action: z.literal('decide-navigation'),id: z.uuid(),accept: z.boolean() }),
]);
export async function editWorld(store: GraphStore, raw: unknown) {
  const { basis } = z.object({ basis: z.string() }).parse(raw), change = actions.parse(raw);
  const old = currentFile(store.dir,file), data = catalog.parse(old ? JSON.parse(old) : {});
  if (hashValue(data) !== basis) throw new Error('Book materials changed. Reopen the collection.');
  if (change.action === 'type') {
    const t = change.type, same = data.types.find(v => v.id === t.id);
    if (new Set(t.fields.map(f => f.key)).size !== t.fields.length) throw new Error('Each field needs its own key.');
    for (const f of t.fields) if (f.kind === 'choice' && (!f.choices.length || new Set(f.choices).size !== f.choices.length)) throw new Error('Give each choice a distinct value.');
    const next = { ...t,sidebar: same?.sidebar ?? false };
    for (const e of data.entries.filter(e => e.type === t.id)) validateValues(next,e.values);
    data.types = [...data.types.filter(v => v.id !== t.id),next];
  } else if (change.action === 'entry') {
    const e = change.entry,t = data.types.find(t => t.id === e.type);
    if (!t) throw new Error('Choose a material type.');
    validateValues(t,e.values);
    if ([e.effective,e.disclosed].some(s => s && !store.order().includes(s))) throw new Error('Choose a scene in the manuscript.');
    const p = store.project;
    const links = { world: data.entries.map(e => e.id),character: [...p.characters.keys()],scene: [...p.scenes.keys()],location: p.locations.locations.map(v => v.id),
      thread: [...p.threads.keys()],material: p.research.sources.map(s => s.id) };
    for (const r of e.relations) if (!links[r.kind].includes(r.id) || r.kind === 'world' && r.id === e.id) throw new Error('Choose another existing entry for the relationship.');
    data.entries = [...data.entries.filter(v => v.id !== e.id),e];
  } else if (change.action === 'propose-navigation') {
    const t = data.types.find(t => t.id === change.type);
    if (!t || t.sidebar === change.sidebar) throw new Error('Choose a different sidebar placement for this type.');
    data.navigation.push({ id: randomUUID(),type: t.id,sidebar: change.sidebar,before: t.sidebar,reason: change.reason,origin: change.origin,state: 'pending',at: new Date().toISOString() });
  } else {
    const proposal = data.navigation.find(n => n.id === change.id),t = data.types.find(t => t.id === proposal?.type);
    if (!t || !proposal || proposal.state !== 'pending' || t.sidebar !== proposal.before) throw new Error('Review a current sidebar proposal.');
    if (change.accept) t.sidebar = proposal.sidebar;
    proposal.state = change.accept ? 'accepted' : 'rejected';
  }
  const files = [{ file,before: old,after: JSON.stringify(data,null,2) + '\n' }];
  applyFileTransaction(store.dir,files);
  await store.repo.commitReviewed('Book materials · ' + change.action,files);
  return worldCatalog(store.dir);
}
export function visibleWorld(store: GraphStore,scene: string) {
  const reading = store.order(),story = storyChronology(store.project);
  if (!reading.includes(scene)) throw new Error('Choose a scene in this manuscript.');
  return worldCatalog(store.dir).entries.filter(e => (!e.effective || story.includes(e.effective) && story.indexOf(e.effective) <= story.indexOf(scene)) &&
    (!e.disclosed || reading.includes(e.disclosed) && reading.indexOf(e.disclosed) <= reading.indexOf(scene)));
}
export function worldText(dir: string,key: string) {
  const data = worldCatalog(dir),e = data.entries.find(e => e.id === key),t = data.types.find(t => t.id === e?.type);
  if (!e || !t) return null;
  return { title: e.title,passage: [t.title + ' · ' + e.title,...e.aliases.map(a => 'Alias · ' + a),
    ...t.fields.filter(f => e.values[f.key] !== undefined).map(f => f.label + ' · ' + String(e.values[f.key])),
    ...e.relations.map(r => r.label + ' · ' + r.kind + ' · ' + r.id)].join('\n') };
}
