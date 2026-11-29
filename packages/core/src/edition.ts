import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { Id, SceneCard } from './schemas/index.js';
import type { Project } from './project.js';
import { canonical, sha } from './util.js';

const RevisionId = z.string().regex(/^[0-9a-f]{64}$/);
const ChapterRecord = z.object({ act: Id, actTitle: z.string(), id: Id, title: z.string(), scenes: z.array(Id) });
const Receipt = z.object({ revision: RevisionId, title: z.string(), encounterPurpose: z.string().nullable() });
const Edition = z.object({
  version: z.literal(1), chapters: z.array(ChapterRecord), accepted: z.record(Id, Receipt),
});
const Revision = z.object({
  version: z.literal(1), scene: Id, card: SceneCard, passage: z.string(),
  act: Id, chapter: Id, chapterTitle: z.string(), actTitle: z.string(),
  chapterNumber: z.number().int().positive(), sceneNumber: z.number().int().positive(),
  povMode: z.string(), tense: z.string(),
  boundaries: z.string(), explicitness: z.string(),
});
export type ApprovedRevision = z.infer<typeof Revision>;
export type ApprovedEdition = z.infer<typeof Edition>;
const manifest = 'edition/approved.json';
const revisionPath = (revision: string) => 'edition/revisions/' + RevisionId.parse(revision) + '.json';
const digest = (record: unknown) => sha(canonical(record), 64);

export function approvedEdition(dir: string): ApprovedEdition {
  const file = path.join(dir, manifest);
  return fs.existsSync(file) ? Edition.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) : { version: 1, chapters: [], accepted: {} };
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
    povMode: p.book.pov_mode, tense: p.book.tense,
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
  const chapters = outline(p);
  for (const chapter of chapters) {
    if (!edition.chapters.some(c => c.id === chapter.id)) {
      insertInReadingOrder(edition.chapters, chapters.map(c => c.id), c => c.id, { ...chapter, scenes: [] });
    }
  }
  for (const chapter of edition.chapters) chapter.scenes = chapter.scenes.filter(scene => scene !== id);
  const target = edition.chapters.find(c => c.id === record.chapter)!;
  insertInReadingOrder(target.scenes, chapters.find(c => c.id === target.id)!.scenes, scene => scene, id);
  const file = revisionPath(revision);
  if (fs.existsSync(path.join(p.dir, file))) readApprovedRevision(p.dir, revision);
  else write(file, JSON.stringify(record, null, 2) + '\n');
  edition.accepted[id] = { revision, title: record.card.title, encounterPurpose: record.card.encounter?.purpose ?? null };
  write(manifest, JSON.stringify(edition, null, 2) + '\n');
  return revision;
}
