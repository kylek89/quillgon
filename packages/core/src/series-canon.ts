import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { approvedEdition, editionFingerprint, readApprovedRevision } from './edition.js';
import { applyFileTransaction, currentFile } from './file-transaction.js';
import { preserveSource, savedSource, sourceFile } from './citations.js';
import { PassageCitation } from './source-fields.js';
import { Id } from './schemas/index.js';
import { GraphStore } from './store.js';
import { worldCatalog } from './world.js';
import { storyChronology } from './chronology.js';
import { hashValue } from './util.js';
import type { BookLibrary } from './library.js';

const localId = z.object({ kind:z.enum(['character','location','thread','world']),id:Id });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const entry = z.object({
  id:z.uuid(),shared:z.uuid(),local:localId,sourceEntity:localId,series:z.uuid(),volume:z.uuid(),volumeTitle:z.string(),
  edition:hash,scene:Id,revision:hash,start:z.number().int().nonnegative(),end:z.number().int().nonnegative(),
  title:z.string(),citation:PassageCitation,disclosed:Id,known:z.array(Id),at:z.iso.datetime(),
});
const permit = z.object({ volume:z.uuid(),series:z.uuid(),edition:hash,through:Id,scenes:z.array(Id) });
const decision = z.object({ entry:z.uuid(),at:z.iso.datetime(),revision:hash,action:z.enum(['defer','keep','replace']),note:z.string().max(1000),replacement:z.uuid().optional() });
const schema = z.object({ grants:z.array(permit).default([]),entries:z.array(entry).default([]),decisions:z.array(decision).default([]),ripple:z.boolean().default(false) });
const file = 'canon/series/canon.json', membership = 'canon/series/membership.json';
const place = z.object({ book:z.uuid(),series:z.uuid().nullable(),earlier:z.array(z.uuid()) });
const decode = (dir:string) => schema.parse(JSON.parse(currentFile(dir,file) ?? '{}'));
const serialize = (data:unknown) => JSON.stringify(data,null,2) + '\n';
export function saveSeriesPosition(dir:string,book:string,series:string | null,earlier:string[]) {
  const before = currentFile(dir,membership);
  if (!series && !before) return;
  const after = serialize(place.parse({book,series,earlier}));
  if (after !== before) applyFileTransaction(dir,[{file:membership,before,after}]);
}
function entities(store:GraphStore) {
  const p = store.project;
  return [...p.characters.values()].map(c => ({kind:'character',id:c.id,title:c.bio.name})).concat(
    p.locations.locations.map(c => ({kind:'location',id:c.id,title:c.name})),
    [...p.threads.values()].map(c => ({kind:'thread',id:c.id,title:c.title})),
    worldCatalog(store.dir).entries.map(c => ({kind:'world',id:c.id,title:c.title})));
}
function openVolume<T>(dir:string, read:(s:GraphStore) => T) {
  const store = GraphStore.open(dir,{noIndex:true});
  try { return read(store); } finally { store.close(); }
}
function volumes(lib:BookLibrary,id:string) {
  const book = lib.book(id);
  if (!book.series || book.trashed) throw new Error('Choose an active volume in a series.');
  const earlier = lib.view().books.filter(b => b.series === book.series && !b.trashed && !b.missing && b.position < book.position).sort((a,b) => a.position-b.position);
  return {book,earlier};
}
export function seriesWorkspace(lib:BookLibrary,id:string) {
  const {book,earlier} = volumes(lib,id), data = decode(book.dir);
  return {...data,basis:hashValue(data),earlier:earlier.map(b => ({id:b.id,title:b.title})),
    local:openVolume(book.dir,s => ({entities:entities(s),scenes:s.order().map(id => ({id,title:s.scene(id).card.title}))})),
    evidence:data.entries.map(e => ({id:e.id,quote:savedSource(book.dir,e.citation).passage}))};
}
export function seriesSource(lib:BookLibrary,target:string,volume:string,editionId?:string) {
  const source = volumes(lib,target).earlier.find(b => b.id === volume);
  if (!source) throw new Error('Only earlier volumes of this series are available.');
  const edition = approvedEdition(source.dir,editionId), scenes = edition.chapters.flatMap(c => c.scenes.map(id => ({id,title:edition.accepted[id].title,chapter:c.title})));
  return {id:volume,title:source.title,edition:editionFingerprint(edition),scenes,entities:openVolume(source.dir,entities)};
}
export function seriesPassage(lib:BookLibrary,target:string,volume:string,editionId:string,scene:string) {
  const source = volumes(lib,target).earlier.find(b => b.id === volume);
  if (!source) throw new Error('This volume is outside the series boundary.');
  const approved = approvedEdition(source.dir,hash.parse(editionId)).accepted[Id.parse(scene)];
  if (!approved) throw new Error('Choose a scene in the approved source edition.');
  const revision = readApprovedRevision(source.dir,approved.revision);
  return {title:revision.card.title,revision:approved.revision,passage:revision.passage};
}
const command = z.discriminatedUnion('action',[
  z.object({action:z.literal('grant'),volume:z.uuid(),edition:hash,through:Id}),
  z.object({action:z.literal('revoke'),volume:z.uuid()}),
  z.object({action:z.literal('ripple'),enabled:z.boolean()}),
  z.object({action:z.literal('link'),volume:z.uuid(),sourceEntity:localId,local:localId,scene:Id,edition:hash,
    start:z.number().int().nonnegative(),end:z.number().int().positive(),disclosed:Id,known:z.array(Id).max(200),replaces:z.uuid().optional(),note:z.string().max(1000).default('')}),
  z.object({action:z.literal('decide'),id:z.uuid(),revision:hash,choice:z.enum(['defer','keep']),note:z.string().trim().min(1).max(1000)}),
]);
export function editSeriesCanon(lib:BookLibrary,id:string,raw:unknown) {
  const {book,earlier} = volumes(lib,id), before = currentFile(book.dir,file), data = decode(book.dir);
  if (z.object({basis:z.string()}).parse(raw).basis !== hashValue(data)) throw new Error('Series canon changed. Reopen the volume.');
  const c = command.parse(raw),at = new Date().toISOString();
  if (c.action === 'ripple') data.ripple = c.enabled;
  else if (c.action === 'revoke') data.grants = data.grants.filter(g => g.volume !== c.volume);
  else if (c.action === 'decide') {
    const preview = seriesRipples(lib,id).find(p => p.id === c.id && p.revision === c.revision);
    if (!preview) throw new Error('Preview the current source change before deciding.');
    data.decisions.push({entry:c.id,at,revision:c.revision,action:c.choice,note:c.note});
  } else {
    const source = seriesSource(lib,id,c.volume,c.edition);
    if (c.action === 'grant') {
      const through = source.scenes.findIndex(s => s.id === c.through);
      if (through < 0) throw new Error('Choose the last source scene already disclosed to this audience.');
      data.grants = [...data.grants.filter(g => g.volume !== c.volume),{volume:c.volume,series:book.series!,edition:c.edition,through:c.through,scenes:source.scenes.slice(0,through+1).map(s => s.id)}];
    } else {
      if (!data.grants.some(g => g.volume === c.volume && g.series === book.series && g.edition === c.edition && g.scenes.includes(c.scene))) throw new Error('The scene falls outside this volume’s approved exposure policy.');
      const match = (a:{kind:string;id:string},b:{kind:string;id:string}) => a.kind === b.kind && a.id === b.id;
      if (!source.entities.some(e => match(e,c.sourceEntity))) throw new Error('Choose a source entity in the earlier volume.');
      openVolume(book.dir,s => {
        if (!entities(s).some(e => match(e,c.local)) || !s.order().includes(c.disclosed) || c.known.some(k => !s.project.characters.has(k))) throw new Error('Choose current local entities and a disclosure scene.');
      });
      const s = seriesPassage(lib,id,c.volume,c.edition,c.scene);
      if (c.end > s.passage.length || c.start >= c.end || c.end-c.start > 12000) throw new Error('Select up to 12,000 characters from the approved passage.');
      const quote = s.passage.slice(c.start,c.end);
      if (!quote.trim()) throw new Error('Select words from the approved passage.');
      const key = randomUUID(),sourceDir = earlier.find(b => b.id === c.volume)!.dir;
      const inherited = decode(sourceDir).entries.find(e => match(e.local,c.sourceEntity))?.shared;
      const shared = inherited ?? sourceFile('series',c.volume + ':' + c.sourceEntity.kind + ':' + c.sourceEntity.id);
      if (data.entries.some(e => match(e.local,c.local) && e.shared !== shared)) throw new Error('This local entity is linked to another series identity.');
      const title = source.title + ' · ' + s.title;
      if (c.replaces && !seriesRipples(lib,id).some(r => r.id === c.replaces && r.volume === c.volume && r.scene === c.scene && r.revision === s.revision &&
        data.entries.some(e => e.id === c.replaces && e.shared === shared && match(e.local,c.local)))) throw new Error('Preview the changed approved passage before replacing its evidence.');
      const citation = preserveSource(book.dir,{kind:'series',key,file:sourceFile('series',key),title,passage:quote});
      data.entries.push({id:key,shared,local:c.local,sourceEntity:c.sourceEntity,series:book.series!,volume:c.volume,volumeTitle:source.title,edition:c.edition,scene:c.scene,
        revision:s.revision,start:c.start,end:c.end,title,citation,disclosed:c.disclosed,known:[...new Set(c.known)],at});
      if (c.replaces) data.decisions.push({entry:c.replaces,at,revision:s.revision,action:'replace',note:c.note,replacement:key});
    }
  }
  applyFileTransaction(book.dir,[{file,before,after:serialize(data)}]);
  return seriesWorkspace(lib,id);
}
export function seriesRipples(lib:BookLibrary,id:string) {
  const {book,earlier} = volumes(lib,id), data = decode(book.dir);
  if (!data.ripple) return [];
  return data.entries.flatMap(e => {
    const src = earlier.find(b => b.id === e.volume);
    if (!src || e.series !== book.series || data.decisions.some(d => d.entry === e.id && d.action === 'replace')) return [];
    const edition = approvedEdition(src.dir), s = edition.accepted[e.scene];
    if (!s || s.revision === e.revision) return [];
    return [{id:e.id,volume:e.volume,scene:e.scene,title:e.title,edition:editionFingerprint(edition),revision:s.revision,oldQuote:savedSource(book.dir,e.citation).passage,
      decision:data.decisions.filter(d => d.entry === e.id && d.revision === s.revision).at(-1) ?? null}];
  });
}
export function eligibleSeries(store:GraphStore,at:string | null,perspective:'reader' | 'pov' | 'author') {
  const data = decode(store.dir), position = place.nullable().parse(JSON.parse(currentFile(store.dir,membership) ?? 'null'));
  if (!position || position.book !== store.book.book_id) return [];
  const sequence = store.order(), story = storyChronology(store.project), pov = at && store.scene(at).card.pov;
  return data.entries.filter(e => {
    if (e.series !== position.series || !position.earlier.includes(e.volume) || data.decisions.some(d => d.entry === e.id && d.action === 'replace')) return false;
    if (!data.grants.some(g => g.series === position.series && g.volume === e.volume && g.scenes.includes(e.scene))) return false;
    if (perspective === 'author') return true;
    const disclosure = sequence.indexOf(e.disclosed);
    return !!at && disclosure >= 0 && disclosure < sequence.indexOf(at) && story.indexOf(e.disclosed) >= 0 && story.indexOf(e.disclosed) < story.indexOf(at) &&
      (perspective === 'reader' || !!pov && e.known.includes(pov));
  });
}
