import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { Id } from './schemas/index.js';
import { draftRevision, sceneIdentity } from './scene-versions.js';
import { applyFileTransaction, currentFile, type FileChange } from './file-transaction.js';
import { paths } from './project.js';
import type { GraphStore } from './store.js';
import { canonical, sha, wordCount } from './util.js';
import { PassageCitation } from './source-fields.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const integer = z.number().int().nonnegative();
const label = z.string().trim().min(1).max(300);
const audit = z.object({ run: z.string(),call: integer,model: z.string(),pov: Id,tense: z.string(),cast: z.array(Id),
  requestedWords: integer.nullable(),sceneLimit: integer.nullable(),resultWords: integer,sources: z.array(PassageCitation) });
const portion = z.object({ scene: Id, file: z.uuid(), revision: digest, cardBasis: digest, start: integer, end: integer,
  original: z.string().max(500000), replacement: z.string().max(500000), reason: z.string().max(4000).default(''),audit: audit.optional() });
const provenance = z.object({ run: z.string().max(150).optional(), call: integer.optional(), model: z.string().max(250).optional(),
  cost: z.number().finite().nonnegative().nullable().optional(), source: z.string().max(300).optional() });
const groupInput = z.object({ title: label, changes: z.array(portion).min(1).max(160) });
const input = z.object({ title: label, origin: z.enum(['author','director','report']), receipts: provenance.default({}), groups: z.array(groupInput).min(1).max(50) });
const group = groupInput.extend({ id: z.uuid(), dependencies: z.array(z.object({ scene: Id, reason: z.string() })) });
const saved = input.extend({ id: z.uuid(), at: z.iso.datetime(), groups: z.array(group), validation: z.literal('Source identities, ranges and independent groups verified') });
const decision = z.object({ state: z.enum(['accepted','rejected']), at: z.iso.datetime(), reason: z.string().max(4000) });
type Group = z.infer<typeof group>;
type Change = z.infer<typeof portion>;
const root = (id: string) => 'operations/' + z.uuid().parse(id);
const receipt = (id: string, gid: string) => root(id) + '/decisions/' + z.uuid().parse(gid) + '.json';
const print = (data: unknown) => JSON.stringify(data, null, 2) + '\n';
const normal = (s: string) => s.replace(/\r\n/g, '\n');
const basis = (value: unknown) => sha(canonical(value), 64);

export function editSource(store: GraphStore, scene: string) {
  store.reload();
  const entry = store.scene(Id.parse(scene));
  if (!entry.prose) throw new Error('Draft this scene before proposing a passage edit.');
  const identity = store.ensureSceneVersion(scene);
  return { scene, file: identity.file, revision: identity.working, cardBasis: basis(entry.card), title: entry.card.title, passage: normal(entry.prose.body) };
}

function assertCurrent(store: GraphStore, edit: Change) {
  const entry = store.scene(edit.scene), identity = sceneIdentity(store.dir, edit.scene);
  const text = normal(entry.prose?.body ?? '');
  if (entry.card.lock === 'prose' || entry.card.lock === 'both' || entry.card.status === 'locked') throw new Error('Unlock the passage before editing ' + edit.scene + '.');
  if (!identity || identity.file !== edit.file || identity.working !== edit.revision || basis(entry.card) !== edit.cardBasis ||
    text !== draftRevision(store.dir, edit.file, edit.revision).passage) throw new Error('The source changed in ' + edit.scene + '. Review a fresh proposal.');
  if (edit.start > edit.end || edit.end > text.length || text.slice(edit.start, edit.end) !== edit.original)
    throw new Error('The selected words no longer match their exact range in ' + edit.scene + '.');
  if (edit.original === edit.replacement) throw new Error('Change the selected words before saving a proposal.');
}
function byScene(changes: Change[]) {
  const scenes = new Map<string, Change[]>();
  for (const edit of changes) {
    const edits = scenes.get(edit.scene) ?? []; edits.push(edit); scenes.set(edit.scene, edits);
  }
  for (const edits of scenes.values()) {
    edits.sort((a,b) => b.start - a.start);
    for (let i = 1; i < edits.length; i++) if (edits[i].end > edits[i-1].start || edits[i].start === edits[i-1].start)
      throw new Error('Overlapping passage edits must be combined into a single replacement.');
  }
  return scenes;
}
function reviewedText(store: GraphStore, scene: string, edits: Change[]) {
  let passage = normal(store.scene(scene).prose?.body ?? '');
  for (const e of edits) passage = passage.slice(0,e.start) + e.replacement + passage.slice(e.end);
  if (!passage.trim()) throw new Error('A reviewed change must leave some prose in the scene.');
  return passage.trim();
}
function dependencies(store: GraphStore, targets: Set<string>) {
  const edges = [...store.project.threads.values(), ...store.project.obligations.values()];
  return edges.flatMap(e => {
    if (!e.setup_scene || !e.payoff_scene) return [];
    const related = targets.has(e.setup_scene) ? e.payoff_scene : targets.has(e.payoff_scene) ? e.setup_scene : null;
    return related && !targets.has(related) ? [{ scene: related, reason: 'Linked setup or payoff · ' + e.id }] : [];
  });
}
function load(store: GraphStore, id: string) {
  const text = currentFile(store.dir, root(id) + '/proposal.json');
  if (!text) throw new Error('This edit proposal could not be found.');
  const value = saved.parse(JSON.parse(text));
  if (value.id !== id) throw new Error('The proposal identity differs from its folder.');
  return value;
}
function state(store: GraphStore, id: string, gid: string) {
  const text = currentFile(store.dir, receipt(id, gid));
  return text ? decision.parse(JSON.parse(text)) : null;
}
export function inspectEdit(store: GraphStore, id: string) {
  const proposal = load(store,id);
  return { ...proposal, groups: proposal.groups.map(g => ({ ...g, decision: state(store,id,g.id),
    changes: g.changes.map(e => ({ ...e, removedWords: wordCount(e.original), addedWords: wordCount(e.replacement) })) })) };
}
export function listEdits(store: GraphStore) {
  const folder = path.join(store.dir,'operations');
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter(id => z.uuid().safeParse(id).success && fs.existsSync(path.join(folder,id,'proposal.json'))).map(id => {
    const p = load(store,id);
    return { id, title: p.title, origin: p.origin, at: p.at, total: p.groups.length, pending: p.groups.filter(g => !state(store,id,g.id)).length };
  }).sort((a,b) => b.at.localeCompare(a.at));
}
export async function proposeEdit(store: GraphStore, raw: unknown) {
  const proposed = input.parse(raw);
  store.reload();
  const used = new Set<string>();
  const groups = proposed.groups.map(g => {
    for (const e of g.changes) assertCurrent(store,e);
    const scenes = byScene(g.changes);
    for (const [id, edits] of scenes) {
      if (used.has(id)) throw new Error('Put dependent edits to the same scene into one review group.');
      used.add(id); reviewedText(store,id,edits);
    }
    return { ...g, id: randomUUID(), dependencies: dependencies(store,new Set(scenes.keys())) };
  });
  const value = saved.parse({ ...proposed, id: randomUUID(), at: new Date().toISOString(), groups, validation: 'Source identities, ranges and independent groups verified' });
  const file = root(value.id) + '/proposal.json';
  applyFileTransaction(store.dir,[{ file, before: null, after: print(value) }]);
  const sources = groups.flatMap(g => g.changes.flatMap(e => ['scenes/' + e.scene + '/identity.json', 'edition/drafts/' + e.file + '/' + e.revision + '.json']));
  await store.commit('Save edit proposal · ' + value.title, { files: [file, ...new Set(sources)] });
  return inspectEdit(store,value.id);
}
function prepare(store: GraphStore, group: Group, origin: 'director'|'author'|'report') {
  store.reload();
  for (const e of group.changes) assertCurrent(store,e);
  const guards: FileChange[] = [];
  const edits = [...byScene(group.changes)].flatMap(([scene, ranges]) => {
    const file = paths.card(scene), card = currentFile(store.dir,file);
    guards.push({ file, before: card, after: card });
    return store.planProseEdit(scene,reviewedText(store,scene,ranges),origin === 'author' ? 'author' : 'revised');
  });
  return [...edits,...guards];
}
export async function decideEdit(store: GraphStore, id: string, gid: string, raw: unknown, partial?: (count: number) => void) {
  const vote = decision.omit({ at: true }).parse(raw), proposal = load(store,id);
  const group = proposal.groups.find(g => g.id === gid);
  if (!group) throw new Error('Unknown edit group.');
  const prior = state(store,id,gid);
  if (prior) {
    if (prior.state !== vote.state) throw new Error('This group already has a recorded decision.');
    return inspectEdit(store,id);
  }
  let files: FileChange[] = [];
  if (vote.state === 'accepted') {
    const targets = [...byScene(group.changes).keys()];
    prepare(store,group,proposal.origin);
    await store.commit('Checkpoint author text before ' + group.title, { files: targets.flatMap(id => [paths.prose(id),paths.card(id)]) });
    files = prepare(store,group,proposal.origin);
  }
  files.push({ file: receipt(id,gid), before: null, after: print({ ...vote, at: new Date().toISOString() }) });
  applyFileTransaction(store.dir, files, partial);
  const committed = store.repo.commitReviewed((vote.state === 'accepted' ? 'Accept' : 'Reject') + ' edit group · ' + group.title, files.filter(f => f.before !== f.after));
  store.reload();
  await committed;
  return inspectEdit(store,id);
}
