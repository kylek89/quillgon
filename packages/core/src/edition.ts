import { sceneNarration } from './project.js';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { EncounterKind, Id, SceneCard } from './schemas/index.js';
import type { Project } from './project.js';
import { storyStart } from './story-start.js';
import { StoryStartReceipt } from './story-start-fields.js';
import { AuthorshipSpans,sceneAuthorship } from './authorship.js';
import { canonical, sha } from './util.js';
import { sceneIdentity } from './scene-versions.js';

const RevisionId = z.string().regex(/^[0-9a-f]{64}$/);
const ChapterRecord = z.object({ act: Id, actTitle: z.string(), id: Id, title: z.string(), scenes: z.array(Id) });
const Receipt = z.object({ revision: RevisionId, title: z.string(), encounterPurpose: z.string().nullable(), encounterKind: EncounterKind.optional(), approvedAt: z.iso.datetime().optional(), file: z.uuid().optional() });
const Edition = z.object({
  version: z.literal(1), chapters: z.array(ChapterRecord), accepted: z.record(Id, Receipt),
});
const Revision = z.object({
  version: z.literal(1), scene: Id, card: SceneCard, passage: z.string(),
  act: Id, chapter: Id, chapterTitle: z.string(), actTitle: z.string(),
  chapterNumber: z.number().int().positive(), sceneNumber: z.number().int().positive(),
  povMode: z.string(), tense: z.string(),
  start: StoryStartReceipt.optional(),
  authorship: AuthorshipSpans.optional(),
  boundaries: z.string(), explicitness: z.string(),
});
export type ApprovedRevision = z.infer<typeof Revision>;
export type ApprovedEdition = z.infer<typeof Edition>;
const manifest = 'edition/approved.json';
const revisionPath = (revision: string) => 'edition/revisions/' + RevisionId.parse(revision) + '.json';
const digest = (record: unknown) => sha(canonical(record), 64);

export const editionFingerprint = (edition: ApprovedEdition) => digest(edition);
export function approvedEdition(dir: string, historical?: string): ApprovedEdition {
  const file = path.join(dir, manifest);
  const current = fs.existsSync(file) ? Edition.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) : Edition.parse({ version: 1, chapters: [], accepted: {} });
  if (!historical || digest(current) === historical) return current;
  const saved: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'edition', 'editions', RevisionId.parse(historical) + '.json'), 'utf8'));
  if (digest(saved) !== historical) throw new Error('The approved edition failed its integrity check.');
  return Edition.parse(saved);
}

export function readApprovedRevision(dir: string, revision: string): ApprovedRevision {
  const record: unknown = JSON.parse(fs.readFileSync(path.join(dir, revisionPath(revision)), 'utf8'));
  if (digest(record) !== revision) throw new Error('The approved passage failed its integrity check.');
  return Revision.parse(record);
}

function outline(p: Project) {
  return p.structure.acts.flatMap(a => a.chapters.map(c => ({
    act: a.id, actTitle: a.title, id: c.id, title: c.title, scenes: c.scenes,
  })));
}

export function approvalCandidate(p: Project, id: string) {
  const entry = p.scenes.get(id);
  if (!entry?.prose?.body.trim()) throw new Error('Write a scene before approving its passage.');
  const chapters = outline(p);
  const chapter = chapters.find(c => c.scenes.includes(id));
  if (!chapter) throw new Error('Place the scene in a chapter before approving its passage.');
  const settings = p.book.encounter_planner;
  const record: ApprovedRevision = {
    version: 1, scene: id, card: { ...entry.card, status: 'approved' }, passage: entry.prose.body.replace(/\r\n/g, '\n'),
    act: chapter.act, actTitle: chapter.actTitle, chapter: chapter.id, chapterTitle: chapter.title,
    chapterNumber: chapters.indexOf(chapter) + 1, sceneNumber: chapter.scenes.indexOf(id) + 1,
    povMode: sceneNarration(p.book,entry.card).pov_mode, tense: sceneNarration(p.book,entry.card).tense,
    start: storyStart(p,id).receipt,
    authorship: sceneAuthorship(p.dir,id,entry.prose.body.replace(/\r\n/g,'\n')),
    boundaries: entry.card.encounter ? settings?.boundaries ?? '' : '',
    explicitness: entry.card.encounter ? settings?.explicitness ?? '' : '',
  };
  return { record, revision: digest(record) };
}

// Keep independently accepted placements stable. Insert the new item before its next
// already-accepted neighbour, including when chapters are approved out of order.
function insertInReadingOrder<T>(accepted: T[], current: string[], key: (item: T) => string, item: T) {
  const following = new Set(current.slice(current.indexOf(key(item)) + 1));
  const index = accepted.findIndex(prior => following.has(key(prior)));
  accepted.splice(index < 0 ? accepted.length : index, 0, item);
}

export function pinApprovedPassage(p: Project, id: string, write: (file: string, body: string) => void) {
  const { record, revision } = approvalCandidate(p, id);
  const edition = approvedEdition(p.dir);
  const preserve = () => {
    const file = 'edition/editions/' + digest(edition) + '.json';
    if (!fs.existsSync(path.join(p.dir, file))) write(file, JSON.stringify(edition, null, 2) + '\n');
  };
  if (Object.keys(edition.accepted).length) preserve();
  const chapters = outline(p);
  for (const chapter of chapters) {
    if (!edition.chapters.some(c => c.id === chapter.id)) {
      insertInReadingOrder(edition.chapters, chapters.map(c => c.id), c => c.id, { ...chapter, scenes: [] });
    }
  }
  for (const chapter of edition.chapters) chapter.scenes = chapter.scenes.filter(scene => scene !== id);
  const target = edition.chapters.find(c => c.id === record.chapter)!;
  target.title=record.chapterTitle;target.act=record.act;target.actTitle=record.actTitle;
  insertInReadingOrder(target.scenes, chapters.find(c => c.id === target.id)!.scenes, scene => scene, id);
  const file = revisionPath(revision);
  if (fs.existsSync(path.join(p.dir, file))) readApprovedRevision(p.dir, revision);
  else write(file, JSON.stringify(record, null, 2) + '\n');
  const prior = edition.accepted[id];
  const identity = sceneIdentity(p.dir, id);
  edition.accepted[id] = { revision, title: record.card.title, encounterPurpose: record.card.encounter?.purpose ?? null, encounterKind:record.card.encounter?.kind,
    ...(identity ? { file: identity.file } : {}),
    approvedAt: (prior?.revision === revision && prior.approvedAt) || new Date().toISOString() };
  preserve();
  write(manifest, JSON.stringify(edition, null, 2) + '\n');
  return revision;
}
