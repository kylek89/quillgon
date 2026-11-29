import { z } from 'zod';
import { approvedEdition, editionFingerprint, readApprovedRevision, type ApprovedEdition } from './edition.js';
import { Id } from './schemas/index.js';

export const PublicationMetadata = z.object({
  title: z.string().trim().min(1).max(300), author: z.string().trim().max(200).default(''),
  front: z.string().max(30000).default(''), disclosure: z.string().max(10000).default(''),
  passageDisclosure: z.boolean().optional(),
  series: z.string().trim().max(300).default(''), volume: z.string().trim().max(40).default(''),
  cover: z.uuid().nullable().default(null),
});
export type PublicationMetadata = z.infer<typeof PublicationMetadata>;

const revision = z.string().regex(/^[a-f0-9]{64}$/);
export const ReaderPosition = z.object({ edition: revision, scene: Id, words: z.number().int().nonnegative() });
export type ReaderPosition = z.infer<typeof ReaderPosition>;
const wordPattern = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
function boundary(passage: string, words: number) {
  const matches = [...passage.matchAll(wordPattern)];
  if (!Number.isSafeInteger(words) || words < 0 || words > matches.length) throw new Error('Reading position exceeds the saved scene.');
  return { total: matches.length, end: !words ? 0 : words === matches.length ? passage.length : matches[words - 1].index! + matches[words - 1][0].length };
}
export function readingIndex(dir: string, historical?: string) {
  const edition = approvedEdition(dir, historical);
  return { edition: editionFingerprint(edition), chapters: edition.chapters.filter(c => c.scenes.length).map(c => ({
    id: c.id, title: c.title, act: c.act, actTitle: c.actTitle,
    scenes: c.scenes.map(id => ({ id, title: edition.accepted[id].title, revision: edition.accepted[id].revision })),
  })) };
}
function acceptedPassage(dir: string, edition: ApprovedEdition, scene: string) {
  const ref = edition.accepted[scene];
  if (!ref) throw new Error('This scene is outside the approved reading copy.');
  const record = readApprovedRevision(dir, ref.revision);
  return { scene, revision: ref.revision, title: ref.title, passage: record.passage };
}
export function readAtPosition(dir: string, editionId: string, scene: string, words?: number) {
  const edition = approvedEdition(dir, revision.parse(editionId));
  const saved = acceptedPassage(dir, edition, scene);
  const { total, end } = boundary(saved.passage, words ?? 0);
  return { scene, revision: saved.revision, title: saved.title, passage: words === undefined ? saved.passage : saved.passage.slice(0, end), total };
}

export interface ReaderCitation { scene: string; revision: string; start: number; end: number; text: string }
const ignored = new Set('a an are at be did do does for from had has have he her his how i in is it me of on or she that the their them then there they this to was what when where which who why with would you'.split(' '));
const terms = (s: string) => new Set((s.toLowerCase().match(wordPattern) ?? []).filter(w => !ignored.has(w)));
export function readerEvidence(dir: string, position: ReaderPosition, question: string, followup = '') {
  const pos = ReaderPosition.parse(position);
  const ask = z.string().trim().min(1).max(4000).parse(question);
  const edition = approvedEdition(dir, pos.edition);
  const order = edition.chapters.flatMap(c => c.scenes);
  const stop = order.indexOf(pos.scene);
  if (stop < 0) throw new Error('Reading position is outside this edition.');
  const current = terms(ask), previous = terms(followup.slice(0, 4000));
  const citations: (ReaderCitation & { score: number })[] = [];
  for (const scene of order.slice(0, stop + 1)) {
    const saved = acceptedPassage(dir, edition, scene);
    const text = scene === pos.scene ? saved.passage.slice(0, boundary(saved.passage, pos.words).end) : saved.passage;
    for (const match of text.matchAll(/[^.!?\n]+(?:[.!?]+[”’"']*)?/gu)) {
      const line = match[0].trim();
      if (!line) continue;
      const words = terms(line), hits = [...current].filter(w => words.has(w)).length;
      const related = [...previous].filter(w => words.has(w)).length;
      const score = hits * 4 + (hits || !current.size ? related : 0);
      if (!score) continue;
      const start = match.index! + match[0].indexOf(line);
      citations.push({ scene, revision: saved.revision, start, end: start + line.length, text: line, score });
    }
  }
  return citations.sort((a, b) => b.score - a.score).slice(0, 3).map(({ scene, revision, start, end, text }) => ({ scene, revision, start, end, text }));
}

export function boundedCitation(dir: string, pos: ReaderPosition, cited: Pick<ReaderCitation, 'scene' | 'revision' | 'start' | 'end'>) {
  ReaderPosition.parse(pos);
  const edition = approvedEdition(dir, pos.edition), order = edition.chapters.flatMap(c => c.scenes);
  const cutoff = order.indexOf(pos.scene), where = order.indexOf(cited.scene);
  if (where < 0 || cutoff < 0 || where > cutoff || edition.accepted[cited.scene].revision !== cited.revision) throw new Error('This source falls outside the reader’s position.');
  const record = acceptedPassage(dir, edition, cited.scene);
  const last = cited.scene === pos.scene ? boundary(record.passage, pos.words).end : record.passage.length;
  if (!Number.isInteger(cited.start) || !Number.isInteger(cited.end) || cited.start < 0 || cited.start >= cited.end || cited.end > last) throw new Error('This passage crosses the reader’s position.');
  return { ...cited, text: record.passage.slice(cited.start, cited.end) };
}
