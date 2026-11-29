import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { GraphStore } from './store.js';
import { approvalCandidate, approvedEdition, pinApprovedPassage, readApprovedRevision } from './edition.js';
import { storyStart } from './story-start.js';
import { StoryStartPolicy } from './story-start-fields.js';
import { paths, serialise } from './project.js';
import { Id, ProseMeta } from './schemas/index.js';
import { recordSceneVersion } from './scene-versions.js';
import { applyFileTransaction, currentFile, type FileChange } from './file-transaction.js';
import { canonical, hashValue, sha, toYaml, wordCount } from './util.js';

const text = (value: unknown) => JSON.stringify(value,null,2) + '\n';
const scratch = z.object({ id: z.uuid(),scene: Id,title: z.string().trim().min(1).max(180),passage: z.string().trim().min(1).max(500000),
  basis: z.string(),candidate: z.string(),at: z.iso.datetime(),accepted: z.string().nullable() });
const location = (id: string) => 'canon/explorations/' + z.uuid().parse(id) + '.json';
function alternatives(store: GraphStore,scene: string) {
  const folder = path.join(store.dir,'canon','explorations');
  return fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /^[a-f0-9-]{36}\.json$/.test(f))
    .map(f => scratch.parse(JSON.parse(currentFile(store.dir,location(f.slice(0,-5)))!))).filter(v => v.scene === scene).sort((a,b) => b.at.localeCompare(a.at)) : [];
}
function withPassage(store: GraphStore, scene: string, passage: string) {
  const entry = store.scene(scene), scenes = new Map(store.project.scenes);
  scenes.set(scene,{ ...entry,prose: { body: passage,meta: ProseMeta.parse({ ...entry.prose?.meta,word_count: wordCount(passage),status: 'approved' }) } });
  return { ...store.project,scenes };
}
const fingerprint = (store: GraphStore, scene: string) => {
  const e = store.scene(scene);
  return hashValue([e.card,e.prose?.body,store.book.start_policy,store.places().get(scene),storyStart(store.project,scene).receipt,approvedEdition(store.dir).accepted[scene]?.revision]);
};
export function sceneApproval(store: GraphStore, scene: string) {
  const entry = store.scene(scene), edition = approvedEdition(store.dir), accepted = edition.accepted[scene];
  const start = storyStart(store.project,scene);
  return { basis: fingerprint(store,scene), start: start.receipt,
    bookPolicy: store.book.start_policy ?? null, scenePolicy: entry.card.start_policy ?? null,
    eligible: start.eligible.map(id => ({ id,title: edition.accepted[id].title })),
    candidate: entry.prose?.body.trim() ? approvalCandidate(store.project,scene) : null,
    approved: accepted ? { revision: accepted.revision,record: readApprovedRevision(store.dir,accepted.revision) } : null,
    status: entry.card.status,alternatives: alternatives(store,scene) };
}
export function explorationSource(store: GraphStore, scene: string,id: string) {
  const draft = scratch.parse(JSON.parse(currentFile(store.dir,location(id)) ?? 'null'));
  if (draft.scene !== scene) throw new Error('Choose a draft of this scene.');
  const record = JSON.parse(currentFile(store.dir,'canon/explorations/revisions/' + draft.candidate + '.json') ?? 'null');
  if (!record || sha(canonical(record),64) !== draft.candidate) throw new Error('The provisional source failed its integrity check.');
  return record as ReturnType<typeof approvalCandidate>['record'];
}
export async function setStoryStart(store: GraphStore, scene: string, raw: unknown) {
  const edit = z.object({ scope: z.enum(['book','scene']),basis: z.string(),policy: StoryStartPolicy.nullable() }).parse(raw);
  store.reload();
  const entry = store.scene(scene);
  if (fingerprint(store,scene) !== edit.basis) throw new Error('The scene or its sources changed. Reopen the approval review.');
  if (edit.scope === 'book' && edit.policy?.mode === 'named') throw new Error('Choose a specific entering scene in a scene override.');
  if (edit.scope === 'scene' && ['both','card'].includes(entry.card.lock)) throw new Error('Unlock the scene card to change its starting policy.');
  const p = store.project, book = { ...p.book }, card = { ...entry.card };
  const dest = edit.scope === 'book' ? book : card;
  if (edit.policy) dest.start_policy = edit.policy;
  else delete dest.start_policy;
  const scenes = new Map(p.scenes); scenes.set(scene,{ ...entry,card });
  storyStart({ ...p,book,scenes },scene);
  if (edit.scope === 'book') store.saveBook(book);
  else store.saveCard(card);
  await store.commit('Update story start for ' + (edit.scope === 'book' ? book.title : scene),{ files: [edit.scope === 'book' ? paths.book : paths.card(scene)] });
  return sceneApproval(store,scene);
}
export async function saveExploration(store: GraphStore,scene: string,raw: unknown) {
  const edit = scratch.pick({ title: true,passage: true,basis: true }).extend({ id: z.uuid().optional(),previous: z.string().optional() }).parse(raw);
  store.reload();
  if (fingerprint(store,scene) !== edit.basis) throw new Error('The manuscript or entering state changed. Review the current scene.');
  const id = edit.id ?? randomUUID(), file = location(id), before = currentFile(store.dir,file);
  const prior = before ? scratch.parse(JSON.parse(before)) : null;
  if (edit.id && (!prior || prior.scene !== scene || prior.accepted || prior.candidate !== edit.previous)) throw new Error('This exploratory draft has changed.');
  store.ensureSceneVersion(scene);
  const { revision,record } = approvalCandidate(withPassage(store,scene,edit.passage),scene);
  const value = scratch.parse({ ...edit,id,scene,at: new Date().toISOString(),candidate: revision,accepted: null });
  const archive = 'canon/explorations/revisions/' + revision + '.json';
  const files = [{ file,before,after: text(value) },{ file: archive,before: currentFile(store.dir,archive),after: text(record) }];
  applyFileTransaction(store.dir,files);
  await store.repo.commitReviewed('Save exploratory draft · ' + edit.title,files);
  return sceneApproval(store,scene);
}
export async function acceptExploration(store: GraphStore,scene: string,id: string,expected: string) {
  store.reload();
  const file = location(id), before = currentFile(store.dir,file);
  const draft = scratch.parse(JSON.parse(before ?? 'null'));
  if (draft.scene !== scene || draft.candidate !== expected) throw new Error('Review this exact exploratory draft before accepting.');
  if (draft.accepted) return sceneApproval(store,scene);
  const entry = store.scene(scene);
  if (entry.card.status === 'locked' || entry.card.lock !== 'none') throw new Error('Unlock this scene before replacing its passage.');
  const p = withPassage(store,scene,draft.passage);
  if (fingerprint(store,scene) !== draft.basis || approvalCandidate(p,scene).revision !== expected) throw new Error('The manuscript or starting evidence changed. Review and save this alternative against the current scene.');
  const files = new Map<string,FileChange>();
  const write = (name: string,after: string) => { files.set(name,{ file: name,before: currentFile(store.dir,name),after }); };
  store.ensureSceneVersion(scene);
  recordSceneVersion(store.dir,scene,entry.prose ? { title: entry.card.title,passage: entry.prose.body } : null,{ title: entry.card.title,passage: draft.passage },write,undefined,'author');
  pinApprovedPassage(p,scene,write);
  write(paths.prose(scene),serialise.prose(p.scenes.get(scene)!.prose!));
  write(paths.card(scene),toYaml({ ...entry.card,status: 'approved' }));
  write(file,text({ ...draft,accepted: expected }));
  const updates = [...files.values()];
  applyFileTransaction(store.dir,updates);
  const committed = store.repo.commitReviewed('Accept exploratory passage · ' + draft.title,updates);
  store.reload(); await committed;
  return sceneApproval(store,scene);
}
