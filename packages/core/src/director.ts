import { sceneNarration } from './project.js';
import { useProcedures } from './procedures.js';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DirectorInput, DirectorMode, DirectorOutput, DirectorWorkspace } from './agents/director.js';
import { PassageCitation, SourceKind } from './source-fields.js';
import { pinCurrentSource, savedSource } from './citations.js';
import { chatPins } from './attachments.js';
import { editSource, proposeEdit } from './edit-review.js';
import { applyFileTransaction, atomicText, currentFile } from './file-transaction.js';
import { writerContext } from './context.js';
import { storyChronology } from './chronology.js';
import { approvedEdition } from './edition.js';
import { storyStart } from './story-start.js';
import type { Engine } from './engine/engine.js';
import type { GraphStore } from './store.js';
import { hashValue, wordCount } from './util.js';
import { segments } from './text.js';
import { Discovery, requestedDiscoveries } from './discovery-fields.js';
import { visibleWorld } from './world.js';
import { assignedContext,getContext,saveContext,scopedTopic } from './retrieval.js';

const natural = z.number().int().nonnegative();
const target = z.object({ scene: z.string().min(1).max(250),direction: z.string().max(3000).default(''),start: natural.optional(),end: natural.optional(),
  words: natural.max(16000).nullable().default(null),sceneLimit: natural.positive().max(100000).nullable().default(null),
  revision: z.string().regex(/^[a-f0-9]{64}$/).optional() });
export const DirectorRequest = z.object({ id: z.uuid(),message: z.string().trim().min(1).max(5000),mode: DirectorMode,options: natural.min(1).max(8).default(2),
  context: z.uuid().optional(),
  workspace: DirectorWorkspace.optional(),
  targets: z.array(target).max(16).default([]),topic: z.object({ kind: SourceKind,key: z.string() }).nullable().default(null) });
export type DirectorRequest = z.infer<typeof DirectorRequest>;
export const DirectorDraft = DirectorRequest.omit({ id: true, workspace: true }).extend({ message: z.string().max(5000).default(''),mode: DirectorMode.default('discuss'),
  focus: z.string().max(100).default(''),cursor: natural.default(0),viewTurn: z.string().max(100).default('') });
export type DirectorDraft = z.infer<typeof DirectorDraft>;
const composer = 'sources/director/composer.json';
export function directorDraft(store: GraphStore) {
  const text = currentFile(store.dir,composer);
  const draft = DirectorDraft.parse(text ? JSON.parse(text) : {});
  return { draft,basis: hashValue(draft) };
}
export function saveDirectorDraft(store: GraphStore, raw: unknown) {
  const { basis,draft } = z.object({ basis: z.string(),draft: DirectorDraft }).parse(raw);
  const before = currentFile(store.dir,composer);
  if (basis !== hashValue(DirectorDraft.parse(before ? JSON.parse(before) : {}))) throw new Error('This composer changed in another window. Your local draft is retained.');
  applyFileTransaction(store.dir,[{ file: composer,before,after: JSON.stringify(draft) + '\n' }]);
  return { draft,basis: hashValue(draft) };
}
const turnSchema = z.object({ request: DirectorRequest,at: z.iso.datetime(),run: z.string(),replies: z.array(z.object({
  scene: z.string().nullable(),answer: z.string(),citations: z.array(PassageCitation),options: DirectorOutput.shape.options,call: natural,model: z.string()
})),discoveries: z.array(Discovery.extend({ citation: PassageCitation })).optional(),proposal: z.uuid().nullable(),issues: z.array(z.string()) });
type Turn = z.infer<typeof turnSchema>;
const messageFile = (dir: string,id: string) => path.join(dir,'sources','director','turns',z.uuid().parse(id) + '.json');
export function directorTurns(dir: string): Turn[] {
  const folder = path.join(dir,'sources','director','turns');
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter(f => /^[a-f0-9-]{36}\.json$/.test(f)).map(f => turnSchema.parse(JSON.parse(fs.readFileSync(path.join(folder,f),'utf8')))).sort((a,b) => a.at.localeCompare(b.at));
}
export function resolveDirectorScene(store: GraphStore, value: string) {
  const query = value.trim().toLowerCase();
  if (store.project.scenes.has(query)) return query;
  const number = /^(?:scene\s+|#)(\d+)$/.exec(query);
  if (number && store.order()[Number(number[1])-1]) return store.order()[Number(number[1])-1];
  const matches = [...store.project.scenes.values()].filter(s => s.card.title.toLowerCase() === query);
  if (matches.length !== 1) throw new Error(matches.length ? 'Choose the exact scene ID for “' + value + '”: ' + matches.map(s => s.id).join(', ') : 'Unknown scene “' + value + '”.');
  return matches[0].id;
}
export function validateDirectorRequest(store: GraphStore, raw: unknown) {
  const r = DirectorRequest.parse(raw);
  r.targets = r.targets.map(t => ({ ...t,scene: resolveDirectorScene(store,t.scene) }));
  if (new Set(r.targets.map(t => t.scene)).size !== r.targets.length) throw new Error('Give each scene one direction in this request.');
  if (r.mode === 'discover') {
    if (r.targets.length > 1) throw new Error('Choose one source scene per discovery review.');
    requestedDiscoveries(r.message);
  }
  if ((r.mode === 'revise' || r.mode === 'continue') && !r.targets.length) throw new Error('Select the scenes to edit.');
  return r;
}
function chunks(text: string, start: number, end: number) {
  if (start > end || end > text.length) throw new Error('The selected range is outside the current draft.');
  const result: { start: number;end: number }[] = [];
  let at = start, words = 0;
  for (const m of text.slice(start,end).matchAll(/\S+\s*/gu)) {
    const here = start + m.index;
    if (here > at && (words >= 1000 || here + m[0].length-at > 8200)) { result.push({ start: at,end: here }); at = here; words = 0; }
    while (here + m[0].length-at > 8200) { result.push({ start: at,end: at+8200 }); at += 8200; words = 0; }
    words++;
  }
  result.push({ start: at,end }); return result;
}
function windowFor(store: GraphStore, citation: PassageCitation, message: string, budget: number) {
  const saved = savedSource(store.dir,citation);
  const span = saved.passage.slice(citation.start,citation.end);
  let from = 0;
  if (span.length > budget) {
    const words = message.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
    const hits = words.map(w => span.toLowerCase().lastIndexOf(w)).filter(n => n >= 0);
    from = hits.length ? Math.min(span.length-budget,Math.max(0,Math.max(...hits)-Math.floor(budget/3))) : 0;
  }
  return { title: saved.title, text: span.slice(from,from+budget), citation: { ...citation,start: citation.start+from,end: Math.min(citation.end,citation.start+from+budget) } };
}
function preceding(store: GraphStore, scene: string, pov: string) {
  const reading = store.order(), story = storyChronology(store.project), edition = approvedEdition(store.dir);
  const before = new Set(reading.slice(0,Math.max(0,reading.indexOf(scene))));
  const eligible = story.slice(0,Math.max(0,story.indexOf(scene))).filter(id => before.has(id) && !!edition.accepted[id] &&
    (sceneNarration(store.book,store.scene(scene).card).pov_mode === 'third-omniscient' || store.scene(id).card.pov === pov));
  return eligible;
}
function evidence(slots: ReturnType<typeof windowFor>[], answer: DirectorOutput) {
  return answer.evidence.map(e => {
    const s = slots[e.slot-1], offset = s?.text.indexOf(e.quote) ?? -1;
    if (!s || offset < 0) throw new Error('A quoted source did not match the supplied passage.');
    return { ...s.citation,start: s.citation.start+offset,end: s.citation.start+offset+e.quote.length };
  });
}
type Trace = { run: string; current: () => { call: number;model: string } };
type Patch = ReturnType<typeof editSource> & { start: number;end: number;original: string;replacement: string;reason: string;
  audit: { run: string;call: number;model: string;pov: string;tense: string;cast: string[];requestedWords: number | null;sceneLimit: number | null;resultWords: number;sources: PassageCitation[] } };
function stableTarget(store: GraphStore, target: DirectorRequest['targets'][number]) {
  const source = editSource(store, target.scene);
  if (target.revision && target.revision !== source.revision) throw new Error('The selected draft changed. Select the passage again.');
  return source;
}
function checkNarration(store: GraphStore, scene: string, cast: string[], original: string, replacement: string) {
  const prose = (s: string) => s.split('\n').flatMap(p => segments(p).filter(v => !v.dialogue).map(v => v.text)).join(' ');
  if (sceneNarration(store.book,store.scene(scene).card).pov_mode === 'third-limited' && !/\b(?:I|my|mine|we|our)\b/i.test(prose(original)) && /\b(?:I|my|mine|we|our)\b/i.test(prose(replacement)))
    throw new Error('The proposed narration changes the requested viewpoint.');
  for (const character of store.project.characters.values()) {
    if (cast.includes(character.id)) continue;
    const names = [character.bio.name,...character.bio.aliases].filter(Boolean);
    if (names.some(name => replacement.toLowerCase().includes(name.toLowerCase()) && !original.toLowerCase().includes(name.toLowerCase())))
      throw new Error('The proposed passage introduces a character outside the scene cast.');
  }
}
export async function directBook(engine: Engine, raw: unknown, trace: Trace) {
  const store = engine.store, request = validateDirectorRequest(store,raw), file = messageFile(store.dir,request.id);
  if (fs.existsSync(file)) return turnSchema.parse(JSON.parse(fs.readFileSync(file,'utf8')));
  const old = directorTurns(store.dir), pins = chatPins(store,'book-director').pins;
  const originalContext = request.context ? getContext(store,request.context) : null;
  const turn: Turn = { request,at: new Date().toISOString(),run: trace.run,replies: [],proposal: null,issues: [] };
  const groups: { title: string;changes: Patch[] }[] = [];
  for (const t of request.targets.length ? request.targets : [null]) {
    try {
      const source = t ? stableTarget(store,t) : null, card = t ? store.scene(t.scene).card : null;
      if (card && (request.mode === 'revise' || request.mode === 'continue') && (card.status === 'locked' || ['prose','both'].includes(card.lock)))
        throw new Error('The scene is locked.');
      const boundary = t && (card?.start_policy || store.book.start_policy) ? storyStart(store.project,t.scene).receipt : null;
      if (originalContext && t && (originalContext.policy.scene !== t.scene || originalContext.policy.perspective === 'author'))
        throw new Error('Choose context limited to the target scene and its reader or viewpoint.');
      const assigned = t && !originalContext ? assignedContext(store,t.scene).id : null;
      const policy = originalContext ?? (assigned ? getContext(store,assigned) : null);
      const freshContext = policy ? await saveContext(store,{ query:policy.query,policy:policy.policy }) : null;
      const sceneContext = t && !freshContext ? writerContext(store.project,t.scene,null) : null;
      const earlier = boundary ? (boundary.from && boundary.policy.usePassage ? [boundary.from.scene] : []) : t && card ? preceding(store,t.scene,card.pov) : [];
      const allowedWorld = t ? new Set(visibleWorld(store,t.scene).map(e => e.id)) : null;
      const permitted = (c: PassageCitation) => boundary ? c.kind === 'approved' && earlier.includes(c.key) && c.revision === boundary.from?.revision :
        c.kind === 'world' && allowedWorld ? allowedWorld.has(c.key) :
        !t || !['scene','approved','card'].includes(c.kind) || earlier.includes(c.key);
      const scoped = (c: PassageCitation) => !permitted(c) ? null : t && !['scene','approved','card'].includes(c.kind) ? scopedTopic(store,t.scene,c) : c;
      const shared = freshContext ? freshContext.slots.map(s => s.citation) : pins.flatMap(c => scoped(c) ?? []);
      if (request.topic) {
        const topic = pinCurrentSource(store,request.topic.kind,request.topic.key);
        if (!permitted(topic) || freshContext && !shared.some(s => s.kind === topic.kind && s.key === topic.key && s.revision === topic.revision))
          throw new Error('The selected topic is outside this scene’s source boundary.');
        const safe = freshContext ? shared.find(s => s.kind === topic.kind && s.key === topic.key) : scoped(topic);
        if (!safe) throw new Error('This source is unavailable to the selected viewpoint.');
        shared.unshift(safe);
      }
      if (!source && !shared.length && !freshContext) {
        const page = request.workspace;
        if (page?.view === 'scene' && page.id && store.project.scenes.has(page.id)) shared.push(pinCurrentSource(store,'card',page.id));
        else if (page?.view === 'characters' && page.id && store.project.characters.has(page.id)) shared.push(pinCurrentSource(store,'character',page.id));
        else shared.push(pinCurrentSource(store,'planning',page?.view === 'outline' ? 'outline' : page?.view === 'build' && page.id === 'idea' ? 'board' : 'intent'));
      }
      if (earlier.length && !freshContext) {
        const p = pinCurrentSource(store,'approved',earlier.at(-1)!); shared.push({ ...p,start: Math.max(0,p.end-850) });
      }
      const start = t?.start ?? (request.mode === 'continue' ? source!.passage.length : 0);
      const end = request.mode === 'continue' ? start : t?.end ?? source?.passage.length ?? 0;
      const editing = request.mode === 'continue' || request.mode === 'revise';
      const slices = source && editing ? chunks(source.passage,start,end) : [{ start,end }];
      const changes: Patch[] = [];
      for (const [part,range] of slices.entries()) {
        const windows = shared.slice(0,5).map(p => windowFor(store,p,request.message,650)).filter(w => w.text.length);
        const original = source?.passage.slice(range.start,range.end) ?? '';
        if (source) {
          const ref: PassageCitation = { kind: 'scene',key: source.scene,file: source.file,revision: source.revision,storage: 'draft',...range };
          if (range.start < range.end) windows.unshift(windowFor(store,ref,request.message,editing ? 8200 : 3000));
          if (range.start > 0) windows.push(windowFor(store,{ ...ref,start: 0,end: range.start },request.message,850));
        }
        const goal = t?.words == null ? null : Math.floor((part+1)*t.words/slices.length)-Math.floor(part*t.words/slices.length);
        const target = t && source && card ? {
          scene: t.scene,pov: card.pov,povMode: sceneNarration(store.book,card).pov_mode,tense: sceneNarration(store.book,card).tense,cast: [...new Set([card.pov,...card.characters])],direction: t.direction,
          hard_rules: store.project.intent.hard_rules,
          ...(store.book.kind === 'novel' && store.book.encounter_planner?.enabled ? { encounter: {settings: store.book.encounter_planner, plan:card.encounter} } : {}),
          character_direction: freshContext ? (boundary?.policy.facts ?? '') : JSON.stringify({ starting_facts: boundary?.policy.facts,states:sceneContext?.states, timeline:sceneContext?.timeline_events, claims:sceneContext?.claims, voices:sceneContext?.voices, character_profiles:sceneContext?.character_profiles }),
          before: source.passage.slice(Math.max(0,range.start-1000),range.start),after: request.mode === 'continue' ? '' : source.passage.slice(range.end,range.end+400),
          passage: editing ? original : (windows[0]?.text ?? '').slice(0,3000),words: goal,sceneLimit: t.sceneLimit } : null;
        const history = old.filter(o => {
          if (freshContext || o.request.context || (t && o.request.workspace)) return false;
          if (!t) return true;
          const prior = o.request.targets[0];
          if (boundary || o.request.targets.length !== 1 || prior?.scene !== t.scene || !source || !prior.revision || prior.revision !== source.revision) return false;
          if (request.mode === 'continue' && (prior.end ?? source.passage.length) > start) return false;
          return o.replies.every(r => r.citations.every(c => permitted(c) ||
            c.kind === 'scene' && c.key === t.scene && c.revision === source.revision && (request.mode !== 'continue' || c.end <= start)));
        }).slice(-3)
          .flatMap(o => [o.request.message.slice(0,700),o.replies[0]?.answer.slice(0,700) ?? '']);
        const input = DirectorInput.parse({ limited_sources:!!(freshContext || boundary), procedures:useProcedures(store,'director'),mode: request.mode,message: request.message,options: request.options,target,history,
          workspace: request.workspace && (t || freshContext)
            ? { view:request.workspace.view, id:request.workspace.id, title:request.workspace.view, focus:'', work:'', next:'' }
            : request.workspace,
          ...(request.mode === 'discover' ? { quantities: requestedDiscoveries(request.message) } : {}),
          sources: windows.map((w,i) => ({ slot: i+1,title: w.title,text: w.text })) });
        const out = DirectorOutput.parse(await engine.agents.direct(input));
        if (request.mode === 'compare' && out.options.length !== request.options) throw new Error('The comparison did not contain the requested number of options.');
        const cited = evidence(windows,out), detail = trace.current();
        const pageDiscussion = input.workspace?.work && ['discuss','compare'].includes(request.mode);
        if (windows.length && !cited.length && !pageDiscussion) throw new Error('The answer did not cite a supplied source.');
        if (request.mode === 'discover') {
          const items = out.discoveries ?? [], expected = input.quantities ?? {};
          for (const [kind,n] of Object.entries(expected)) if (items.filter(v => v.kind === kind).length !== n)
            throw new Error('The proposed number of ' + kind + ' entries differs from the request.');
          if (Object.keys(expected).length && items.some(v => !(v.kind in expected))) throw new Error('The Director proposed an unrequested entry type.');
          if (new Set(items.map(v => v.kind + '/' + v.title.toLowerCase())).size !== items.length) throw new Error('Two proposed entries have the same identity.');
          turn.discoveries = items.map(v => ({ ...v,citation: evidence(windows,{ ...out,evidence: [v] })[0] }));
        } else if (out.discoveries?.length) throw new Error('A discussion returned unsolicited entries.');
        if (editing && target && source && t) {
          if (out.replacement === null) throw new Error('No replacement was proposed.');
          if (out.narration?.pov !== target.pov || out.narration.tense !== target.tense || out.narration.cast.some(c => !target.cast.includes(c)))
            throw new Error('The proposed passage uses a different viewpoint, tense or cast.');
          let replacement = out.replacement;
          if (goal !== null && wordCount(replacement) !== goal) throw new Error('The proposed passage missed its exact word count.');
          checkNarration(store,t.scene,target.cast,original,replacement);
          if (request.mode === 'continue' && /[\p{L}\p{N}.!?]$/u.test(target.before) && /^[\p{L}\p{N}]/u.test(replacement)) replacement = ' ' + replacement;
          if (/\s$/.test(original) && !/\s$/.test(replacement)) replacement += original.match(/\s+$/)![0];
          if (replacement !== original) changes.push({ ...source,...range,original,replacement,reason: t.direction || request.message,
            audit: { ...detail,run: trace.run,pov: target.pov,tense: target.tense,cast: target.cast,requestedWords: goal,sceneLimit: t.sceneLimit,resultWords: 0,sources: windows.map(w => w.citation) } });
        } else if (out.replacement !== null) throw new Error('A discussion returned an unsolicited manuscript change.');
        turn.replies.push({ scene: t?.scene ?? null,answer: out.answer,citations: cited,options: out.options,...detail });
      }
      if (source && changes.length) {
        let result = source.passage;
        for (const c of [...changes].reverse()) result = result.slice(0,c.start)+c.replacement+result.slice(c.end);
        const total = wordCount(result);
        if (t?.sceneLimit && total > t.sceneLimit) throw new Error('The result exceeds the scene limit of ' + t.sceneLimit + ' words.');
        for (const change of changes) change.audit.resultWords = total;
        if (stableTarget(store,{ ...t!,revision: source.revision }).cardBasis !== source.cardBasis) throw new Error('The scene card changed during review.');
        groups.push({ title: source.title + ' · ' + source.scene,changes });
      }
    } catch (err) { turn.issues.push((t ? t.scene + ' · ' : '') + (err as Error).message); }
  }
  if (groups.length) {
    const fresh = groups.filter(g => { try { const c = g.changes[0]; return stableTarget(store,{ scene: c.scene,revision: c.revision,direction: '',words: null,sceneLimit: null }).cardBasis === c.cardBasis; } catch { return false; } });
    for (const g of groups.filter(g => !fresh.includes(g))) turn.issues.push(g.title + ' · The source changed during the request.');
    if (fresh.length) {
      const p = await proposeEdit(store,{ title: request.message.slice(0,200),origin: 'director',receipts: { run: trace.run,...trace.current() },groups: fresh });
      turn.proposal = p.id;
    }
  }
  atomicText(file,JSON.stringify(turnSchema.parse(turn),null,2) + '\n');
  await store.commit('Record Director conversation',{ files: ['sources/director/turns/' + request.id + '.json'] });
  return turn;
}
