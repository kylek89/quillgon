import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Id, type SceneCard } from './schemas/index.js';
import { limitedSceneIntent, writerContext } from './context.js';
import { PassageCitation,SourceKind } from './source-fields.js';
import { approvedEdition,readApprovedRevision } from './edition.js';
import { currentSource,pinCurrentSource,preserveSource,savedSource,sourceFile,type SourceText } from './citations.js';
import { characterFields } from './character-fields.js';
import { characterProfile } from './character-profiles.js';
import { storyChronology,storyLedger } from './chronology.js';
import { claimView } from './story-claims.js';
import { attachmentList } from './attachments.js';
import { visibleWorld,worldCatalog,worldText } from './world.js';
import { storyStart } from './story-start.js';
import { LocalEmbedder,cosine,tokens } from './embed.js';
import { applyFileTransaction,atomicText,currentFile } from './file-transaction.js';
import { canonical,sha } from './util.js';
import type { GraphStore } from './store.js';
import type { WriterInput } from './agents/contracts.js';
import { touchesOffLimits } from './life.js';
import { eligibleSeries } from './series-canon.js';

const key = z.object({ kind: SourceKind,key: z.string().max(240) });
export const RetrievalPolicy = z.object({ perspective: z.enum(['author','reader','pov']),edition: z.enum(['working','approved']),
  scene: Id.nullable(),budget: z.number().int().min(24).max(4000),pins: z.array(key).max(32).default([]),exclude: z.array(key).max(120).default([]),
  sources: z.array(SourceKind).max(20).optional(),lexicalOnly: z.boolean().default(false) });
export type RetrievalPolicy = z.infer<typeof RetrievalPolicy>;
const slot = z.object({ title: z.string(),citation: PassageCitation,reason: z.string(),boundary: z.string(),tokens: z.number().int().nonnegative() });
const receipt = z.object({ id: z.uuid(),at: z.iso.datetime(),query: z.string(),policy: RetrievalPolicy,used: z.number().int().nonnegative(),slots: z.array(slot),ranking: z.enum(['lexical','hybrid']) });
type Candidate = { kind: z.infer<typeof SourceKind>;key: string;title: string;body: string;boundary: string;linked: boolean;capture: (start: number,end: number) => PassageCitation };
const name = (v: { kind: string;key: string }) => v.kind + '/' + v.key;
const reportFile = (id: string) => 'sources/retrieval/' + z.uuid().parse(id) + '.json';
function candidates(store: GraphStore, policy: RetrievalPolicy): Candidate[] {
  const p = store.project, at = policy.scene,card = at ? store.scene(at).card : null, scoped = policy.perspective !== 'author';
  if (scoped && !at) throw new Error('Choose the scene that limits this viewpoint.');
  if (at && !store.places().has(at)) throw new Error('Choose a scene in manuscript order.');
  const order = store.order(),story = storyChronology(p),edition = approvedEdition(store.dir);
  const approvedOrder = edition.chapters.flatMap(c => c.scenes);
  const prior = new Set(at ? order.slice(0,order.indexOf(at)) : order),earlier = new Set(at ? story.slice(0,story.indexOf(at)) : story);
  const cast = new Set(card ? [card.pov,...card.characters] : []);
  const bound = at && (card?.start_policy || p.book.start_policy) && scoped ? storyStart(p,at).receipt : null;
  const data: Candidate[] = [],allowed = new Set(policy.sources ?? SourceKind.options),excluded = new Set(policy.exclude.map(name));
  const include = (v: Candidate) => {
    if (!allowed.has(v.kind) || excluded.has(name(v)) || !v.body.trim()) return;
    if (p.book.kind !== 'novel' && touchesOffLimits(v.body,p.notebook.off_limits)) return;
    data.push(v);
  };
  function projected(kind: Candidate['kind'],id: string,title: string,body: string,boundary: string,linked = false) {
    const item: SourceText = { kind,key:id,file:sourceFile(kind,id),title,passage:body };
    include({ kind,key:id,title,body,boundary,linked,capture:(s,e) => preserveSource(store.dir,item,s,e) });
  }
  const sequence = policy.edition === 'approved' ? approvedOrder : order;
  for (const id of sequence) {
    const approved = edition.accepted[id],saved = approved && readApprovedRevision(store.dir,approved.revision);
    const current = p.scenes.get(id),snapshot = policy.edition === 'approved' ? saved : current;
    if (!snapshot) continue;
    if (p.book.kind !== 'novel' && (snapshot.card.stories?.some(s => p.stories.get(s)?.sensitive) ||
      [snapshot.card.pov,...snapshot.card.characters].some(s => p.characters.get(s)?.bio.consent === 'objected'))) continue;
    if (scoped && (!prior.has(id) || !earlier.has(id) || policy.perspective === 'pov' && snapshot.card.pov !== card!.pov)) continue;
    if (bound && (!bound.policy.usePassage || bound.from?.scene !== id || policy.edition !== 'approved')) continue;
    const kind = policy.edition === 'approved' ? 'approved' : 'scene',body = ('passage' in snapshot ? snapshot.passage : snapshot.prose?.body ?? '').replace(/\r\n/g,'\n');
    include({ kind,key:id,title:snapshot.card.title,body,boundary:scoped ? 'Earlier in reading order and story time' + (policy.perspective === 'pov' ? ' for this viewpoint' : '') : 'Author’s selected edition',
      linked: snapshot.card.characters.some(c => cast.has(c)),capture: (s,e) => pinCurrentSource(store,kind,id,s,e) });
  }
  for (const c of p.characters.values()) {
    if (policy.perspective === 'reader' || c.bio.sensitive || c.bio.consent === 'objected' || scoped && (!cast.has(c.id) || bound && !bound.policy.useCharacters)) continue;
    let traits = characterProfile(p,c.id,at ?? undefined).entering;
    if (bound) traits = bound.enteringCast.find(v => v.id === c.id)?.traits ?? {};
    else if (policy.edition === 'approved' && at) {
      const accepted = edition.accepted[at],approved = accepted && readApprovedRevision(store.dir,accepted.revision);
      const frozen = approved?.start?.enteringCast.find(v => v.id === c.id);
      if (!frozen && scoped) continue;
      if (frozen) traits = frozen.traits;
    }
    const fields = characterFields.filter(f => traits[f.key] && (!scoped || f.group !== 'Psychology' || policy.perspective === 'pov' && c.id === card?.pov));
    projected('character',c.id,c.bio.name,fields.map(f => f.label + ' · ' + traits[f.key]).join('\n'),'Entering profile' + (scoped ? ' with viewpoint privacy applied' : ''),cast.has(c.id));
  }
  if (bound) return data;
  if (allowed.has('series')) for (const e of eligibleSeries(store,at,policy.perspective)) {
    const s = savedSource(store.dir,e.citation);
    include({kind:'series',key:e.id,title:e.title,body:s.passage,boundary:'Permitted earlier volume, approved source cutoff and local disclosure',linked:cast.has(e.local.id),
      capture:(start,end) => ({...e.citation,start,end})});
  }
  const allowedScenes = new Set(data.filter(v => v.kind === 'scene' || v.kind === 'approved').map(v => v.key));
  for (const c of claimView(p,at,'entering',policy.perspective === 'pov' ? 'character' : policy.perspective,card?.pov).rows) {
    if (scoped && (!allowedScenes.has(c.evidence.scene) || c.kind === 'belief' && policy.perspective === 'reader')) continue;
    projected('fact',c.id,c.subject + ' · ' + c.predicate,c.value + '\n' + c.evidence.quote,'Effective claim with disclosed evidence',cast.has(c.holder ?? ''));
  }
  const glossary = scoped ? new Set([...allowedScenes].flatMap(id => (policy.edition === 'approved' ?
    readApprovedRevision(store.dir,edition.accepted[id].revision).card : p.scenes.get(id)?.card)?.reveals ?? [])) : null;
  for (const f of p.factGlossary.facts) if (!glossary || glossary.has(f.id)) projected('fact',f.id,f.id,f.statement,scoped ? 'Revealed in eligible passage' : 'Author’s fact glossary');
  for (const w of scoped && at ? visibleWorld(store,at) : worldCatalog(store.dir).entries) {
    if (scoped && ((w.effective && !earlier.has(w.effective)) || (w.disclosed && !prior.has(w.disclosed)))) continue;
    const t = worldText(store.dir,w.id);if (t) projected('world',w.id,w.title,t.passage,'Material occurrence and reader disclosure reached',w.relations.some(r => cast.has(r.id)));
  }
  for (const e of storyLedger(p,at ?? undefined,card?.pov).events) {
    if (scoped && (!e.disclosed || !e.occurred || policy.perspective === 'pov' && !e.known || e.placement?.disclosed_in === at || e.placement?.learned_in[card!.pov] === at)) continue;
    projected('event',e.id,e.description,e.description,'Occurrence, disclosure and viewpoint knowledge checked');
  }
  for (const a of attachmentList(store).filter(a => a.current)) {
    const linked = a.subjects.some(s => s.kind === 'scene' && allowedScenes.has(s.id));
    if (scoped && !linked) continue;
    const c = a.versions.at(-1)!.citation,s = savedSource(store.dir,c);
    include({ kind:'material',key:a.id,title:s.title,body:s.passage,boundary: linked ? 'Author linked this material to an eligible scene' : 'Author’s source library',linked,
      capture:(start,end) => ({ ...c,start,end }) });
  }
  if (!scoped) {
    const refs = [{ kind:'planning' as const,key:'intent' },{ kind:'planning' as const,key:'outline' },{ kind:'planning' as const,key:'board' },
      ...store.listReports().filter(f => /^[\w.-]+\.(?:md|txt|json|yaml)$/.test(f)).map(f => ({ kind:'report' as const,key:f }))];
    for (const ref of refs) {
      if (!allowed.has(ref.kind)) continue;
      const s = currentSource(store,ref.kind,ref.key);
      if (s) projected(s.kind,s.key,s.title,s.passage,'Explicit author workspace');
    }
  }
  return data;
}
const dimension = 128;
/** Replace a raw dossier or fact with the portion actually available to this scene. */
export function scopedTopic(store: GraphStore,scene: string,citation: PassageCitation) {
  const policy = RetrievalPolicy.parse({ perspective:'pov',edition:'working',scene,budget:500,sources:[citation.kind] });
  const match = candidates(store,policy).find(v => v.kind === citation.kind && v.key === citation.key);
  if (!match) return null;
  return match.capture(0,match.body.length);
}
function vector(dir: string,body: string,embed: LocalEmbedder) {
  const fingerprint = sha(body,64),file = path.join(dir,'.engine','retrieval','v1',fingerprint + '.json');
  try {
    const record = JSON.parse(fs.readFileSync(file,'utf8'));
    if (Array.isArray(record.v) && record.v.length === dimension && record.v.every(Number.isFinite) && sha(canonical([fingerprint,record.v])) === record.hash) return record.v as number[];
  } catch { /* A missing or damaged derived vector is rebuilt from this book's source. */ }
  const v = embed.embedOne(body);
  atomicText(file,JSON.stringify({ v,hash:sha(canonical([fingerprint,v])) }));return v;
}
export function contextPreview(store: GraphStore,raw: unknown) {
  const { query,policy } = z.object({ query:z.string().trim().min(1).max(2400),policy:RetrievalPolicy }).parse(raw);
  const terms = new Set(tokens(query)), docs = candidates(store,policy), pins = new Set(policy.pins.map(name));
  const embedder = new LocalEmbedder(dimension);
  let mode: 'lexical'|'hybrid' = policy.lexicalOnly ? 'lexical' : 'hybrid';
  const scores = new Map<string,number>();
  if (mode === 'hybrid') try {
    const q = embedder.embedOne(query);for (const d of docs) scores.set(name(d),cosine(q,vector(store.dir,d.body,embedder)));
  } catch { scores.clear();mode = 'lexical'; }
  const ranked = docs.map(d => {
    const lex = [...new Set(tokens(d.title + ' ' + d.body))].filter(w => terms.has(w)).length, exact = query.toLowerCase() === d.key || query.toLowerCase() === d.title.toLowerCase();
    const pinned = pins.has(name(d)),semantic = scores.get(name(d)) ?? 0;
    return { d,weight:(pinned ? 10000 : 0)+(exact ? 1000 : 0)+(d.linked ? 1 : 0)+lex*5+semantic,
      reason:pinned ? 'Pinned by the author' : exact ? 'Exact identity' : lex ? 'Matching words' : d.linked ? 'Linked to the scene' : 'Local embedding similarity',
      relevant:pinned || exact || lex > 0 || d.linked || semantic > 0.12 };
  }).filter(v => v.relevant).sort((a,b) => b.weight-a.weight || name(a.d).localeCompare(name(b.d)));
  let used = 0;
  const slots: z.infer<typeof slot>[] = [];
  for (const { d,reason } of ranked) {
    const max = Math.min(900,(policy.budget-used)*4);
    if (max < 4 || slots.length >= 12) break;
    const word = [...terms].find(t => d.body.toLowerCase().includes(t));
    const hit = word ? d.body.toLowerCase().indexOf(word) : 0;
    const start = Math.min(Math.max(0,d.body.length-max),Math.max(0,hit-100)),end = Math.min(d.body.length,start+max);
    const cost = Math.ceil((end-start)/4);
    slots.push({ title:d.title,reason,boundary:d.boundary,citation:d.capture(start,end),tokens:cost });used += cost;
  }
  return receipt.parse({ id:randomUUID(),at:new Date().toISOString(),query,policy,used,slots,ranking:mode });
}
export async function saveContext(store: GraphStore,raw: unknown) {
  const value = contextPreview(store,raw),file = reportFile(value.id);
  applyFileTransaction(store.dir,[{ file,before:null,after:JSON.stringify(value,null,2)+'\n' }]);
  await store.commit('Record context for ' + value.query.slice(0,100),{ files:[file] });return value;
}
export function getContext(store: GraphStore,id: string) {
  const item = receipt.parse(JSON.parse(currentFile(store.dir,reportFile(id)) ?? 'null'));
  return { ...item,passages:item.slots.map(s => { const text = savedSource(store.dir,s.citation).passage;return text.slice(s.citation.start,s.citation.end); }) };
}
export function contextHistory(store: GraphStore) {
  const folder = path.join(store.dir,'sources','retrieval');
  return (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter(f => /^[a-f0-9-]{36}\.json$/.test(f)).map(f => {
    const r = receipt.parse(JSON.parse(currentFile(store.dir,reportFile(f.slice(0,-5)))!));return { id:r.id,query:r.query,at:r.at,used:r.used };
  }).sort((a,b) => b.at.localeCompare(a.at));
}

export const assignedContext = (store: GraphStore,scene: string) => {
  const file = 'sources/scene-context/' + Id.parse(scene) + '.json', raw = currentFile(store.dir,file);
  return { file,raw,id: raw ? z.uuid().parse(JSON.parse(raw)) : null };
};
/** A source assignment can freeze a dossier or omit it entirely. Only a live dossier follows profile edits. */
export function assignedProfileScope(dir: string, scene: string, character: string, hasStart: boolean) {
  const raw = currentFile(dir,'sources/scene-context/' + Id.parse(scene) + '.json');
  if (!raw) return 'default';
  const stored = currentFile(dir,reportFile(JSON.parse(raw)));
  const {policy} = receipt.parse(JSON.parse(stored ?? 'null'));
  return policy.perspective === 'pov' && (hasStart || policy.edition === 'working') &&
    (!policy.sources || policy.sources.includes('character')) &&
    !policy.exclude.some(e => e.kind === 'character' && e.key === character) ? 'entering' : 'excluded';
}

export async function assignContext(store: GraphStore,id: string,raw: unknown) {
  const { use,previous } = z.object({ use:z.boolean(),previous:z.uuid().nullable() }).parse(raw), r = getContext(store,id);
  if (!r.policy.scene || r.policy.perspective === 'author') throw new Error('Choose a reader or viewpoint policy for the scene writer.');
  const prior = assignedContext(store,r.policy.scene);
  if (prior.id !== previous) throw new Error('This scene already has a newer context choice.');
  if (!use && prior.id !== id) throw new Error('Choose the policy assigned to this scene.');
  const files = [{ file:prior.file,before:prior.raw,after:use ? JSON.stringify(id) + '\n' : null }];
  applyFileTransaction(store.dir,files);await store.repo.commitReviewed('Set writing context for ' + r.policy.scene,files);
}
export async function writerRetrieval(store: GraphStore,scene: string,base: WriterInput): Promise<WriterInput> {
  const { id } = assignedContext(store,scene);
  if (!id) return base;
  const previous = getContext(store,id);
  const current = await saveContext(store,{ policy:previous.policy,query:previous.query });
  // Each writing run rechecks eligibility and preserves the exact excerpts it received.
  const fresh = getContext(store,current.id);
  return applySourceScope(store,base,fresh);
}

function applySourceScope(store: GraphStore,base: WriterInput,fresh: ReturnType<typeof getContext>): WriterInput {
  return { ...base,intent:limitedSceneIntent(base.intent),previous_prose:null,story_so_far:base.card.start_policy?.facts ?? store.book.start_policy?.facts ?? '',
    recent_cards:[],states:[],facts:[],voices:[],character_profiles:[],timeline_events:[],claims:[],threads:[],similar_scenes:[],obligations:{ plant:[],pay:[],keep_open:[] },
    context_sources:fresh.slots.map((slot,i) => ({ title:slot.title,passage:fresh.passages[i],boundary:slot.boundary,receipt:fresh.id })) };
}

/** Inspect eligible sources without committing a model-run receipt. */
export function previewWritingContext(store: GraphStore,scene: string) {
  const base = writerContext(store.project,scene,null);
  const {id} = assignedContext(store,scene);
  if (!id) return base;
  const previous = getContext(store,id);
  const fresh = contextPreview(store,{policy:previous.policy,query:previous.query});
  const passages = fresh.slots.map(s => savedSource(store.dir,s.citation).passage.slice(s.citation.start,s.citation.end));
  return applySourceScope(store,base,{...fresh,passages});
}

/** Build the scene once, including its story start and the author's assigned source policy. */
export function writingContext(store: GraphStore, scene: string, card?: SceneCard) {
  return writerRetrieval(store, scene, writerContext(store.project, scene, store.index, card));
}
export function sceneLimits(input: WriterInput, bookPolicy?: SceneCard['start_policy']) {
  const { encounter_settings, timeline_events, claims, context_sources, character_profiles, voices } = input;
  const policy = input.card.start_policy ?? bookPolicy;
  return { encounter_settings, timeline_events, claims, context_sources, character_profiles, voices,
    starting_passage: policy && input.previous_prose ? input.previous_prose : undefined, starting_facts: policy?.facts, hard_rules: input.intent.hard_rules };
}
export function revisionContext(input: WriterInput, bookPolicy?: SceneCard['start_policy']) {
  return { intent: input.intent, states: input.states, facts: input.facts, ...sceneLimits(input, bookPolicy) };
}
