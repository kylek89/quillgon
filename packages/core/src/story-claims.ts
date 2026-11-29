import { sceneNarration } from './project.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { storyChronology } from './chronology.js';
import { approvedEdition, readApprovedRevision } from './edition.js';
import { paths, sceneOrder, type Project } from './project.js';
import { StoryClaim } from './schemas/index.js';
import type { GraphStore } from './store.js';
import { hashValue } from './util.js';

const claimEdit = StoryClaim.omit({ id: true, evidence: true }).extend({
  basis: z.string(), evidence: StoryClaim.shape.evidence.omit({ end: true }).partial({ start: true }),
});
const normalized = (text: string) => text.trim().toLowerCase();
function subjectKey(c: Omit<StoryClaim, 'id' | 'evidence'>) {
  return JSON.stringify([c.kind, c.holder, c.target, normalized(c.subject), normalized(c.predicate)]);
}

export async function addStoryClaim(store: GraphStore, raw: unknown) {
  const { basis, evidence: source, ...data } = claimEdit.parse(raw);
  const p = store.project, claims = p.claims ?? [];
  if (basis !== hashValue(claims)) throw new Error('Story evidence changed. Review the latest entries before saving.');
  const order = storyChronology(p);
  for (const id of [data.effective, data.disclosed]) if (id && !order.includes(id)) throw new Error('Choose a scene in the manuscript.');
  for (const id of [data.holder, data.target]) if (id && !p.characters.has(id)) throw new Error('Choose a character in this book.');
  if ((data.kind === 'fact') !== (data.holder === null)) throw new Error('Beliefs and relationships need a named holder.');
  if ((data.kind === 'relationship') !== (data.target !== null) || (data.target && data.target === data.holder))
    throw new Error('Choose two different characters for a directed relationship.');
  if (data.kind === 'relationship') data.subject = data.holder!;
  if (data.supersedes) {
    const prior = claims.find(c => c.id === data.supersedes);
    if (!prior || subjectKey(prior) !== subjectKey(data)) throw new Error('Replace an entry about the same subject, holder and property.');
    if (claims.some(c => c.supersedes === prior.id)) throw new Error('This entry was already replaced.');
    if (order.indexOf(data.effective ?? '') < order.indexOf(prior.effective ?? '')) throw new Error('A replacement must take effect at or after the earlier entry.');
  }
  if (approvedEdition(p.dir).accepted[source.scene]?.revision !== source.revision) throw new Error('The approved source changed. Review it before saving.');
  const passage = readApprovedRevision(p.dir, source.revision).passage;
  const start = source.start ?? passage.indexOf(source.quote), end = start + source.quote.length;
  if (start < 0 || passage.slice(start, end) !== source.quote || (source.start === undefined && passage.indexOf(source.quote, start + 1) !== -1))
    throw new Error('Select the exact supporting words in the approved passage.');
  const claim = StoryClaim.parse({ ...data, id: randomUUID(), evidence: { ...source, start, end } });
  store.saveClaims({ claims: [...claims, claim] });
  await store.commit('Record ' + data.kind + ' about ' + data.subject, { files: [paths.claims] });
  return claim;
}

export type ClaimPerspective = 'author' | 'reader' | 'character';
export function claimView(p: Project, scene: string | null, side: 'entering' | 'leaving', perspective: ClaimPerspective, person?: string) {
  const claims = p.claims ?? [], story = storyChronology(p), reading = sceneOrder(p);
  if (scene && !reading.includes(scene)) throw new Error('Choose a scene in the manuscript.');
  if (perspective === 'character' && (!person || !p.characters.has(person))) throw new Error('Choose a viewpoint character.');
  function reached(boundary: string | null, order: string[]) {
    if (!boundary) return true;
    if (!scene || !order.includes(boundary)) return false;
    return order.indexOf(boundary) < order.indexOf(scene) || (side === 'leaving' && boundary === scene);
  }
  const visible = claims.filter(c => reached(c.effective, story) &&
    (perspective === 'author' || reached(c.disclosed, reading)) &&
    (perspective !== 'character' || c.holder === null || c.holder === person));
  const replaced = new Set(visible.flatMap(c => c.supersedes ? [c.supersedes] : []));
  const active = visible.filter(c => !replaced.has(c.id));
  const values = new Map<string, Set<string>>();
  for (const c of active) {
    const key = subjectKey(c), current = values.get(key) ?? new Set<string>();
    current.add(normalized(c.value)); values.set(key, current);
  }
  return { basis: hashValue(claims), rows: active.map(c => ({ ...c, conflict: values.get(subjectKey(c))!.size > 1 })),
    history: visible.filter(c => replaced.has(c.id)) };
}
export type ClaimView = ReturnType<typeof claimView>;

export function writerClaims(p: Project, scene: string, pov: string) {
  if (!p.claims?.length) return [];
  const perspective = (p.scenes.get(scene) ? sceneNarration(p.book,p.scenes.get(scene)!.card).pov_mode : p.book.pov_mode) === 'third-omniscient' ? 'reader' : 'character';
  if (perspective === 'character' && !p.characters.has(pov)) return [];
  const before = claimView(p, scene, 'entering', perspective, pov).rows;
  const through = claimView(p, scene, 'leaving', perspective, pov).rows;
  const name = (id: string) => p.characters.get(id)?.bio.name ?? id;
  const entered = new Set(before.map(c => c.id));
  const changes = through.filter(c => !entered.has(c.id));
  return [...before.slice(-8), ...changes.slice(-8)].slice(-10).map(c => {
    const owner = c.kind === 'relationship' ? name(c.holder!) + ' toward ' + name(c.target!) :
      c.kind === 'belief' ? 'Belief held by ' + name(c.holder!) + ' about ' + c.subject : 'Book fact about ' + c.subject;
    return (entered.has(c.id) ? 'Entering' : 'During the scene') + ' · ' + owner + ' · ' + c.predicate + ' · ' + c.value.slice(0, 180) +
      ' (' + c.certainty + (c.conflict ? ', conflicting evidence' : '') + ')';
  });
}
