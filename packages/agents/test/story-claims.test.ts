import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { addStoryClaim, approvedEdition, checkSavedRevisions, claimView, GraphStore, readApprovedRevision, writerContext, type StoryClaim } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { writer } from '../src/agents/writer/index.js';

it('keeps opposing beliefs, delayed disclosures and independent relationship directions at their story boundaries', async () => {
  const store = GraphStore.open(copyFixture(), { noIndex: true }), p = store.project;
  store.saveTimeline({ events: [] });
  for (const [scene, day] of [['s01', 'Day 2'], ['s02', 'Day 10'], ['s03', 'Day 4'], ['s04', 'Day 11']]) {
    store.saveCard({ ...store.scene(scene).card, pov: 'mara', story_time: { start: day } });
  }
  const passage = 'A copied deed. A copied deed. She saw the genuine seal.';
  store.saveProse('s01', passage, 'author');
  store.setSceneStatus('s01', { status: 'approved' });
  const revision = approvedEdition(store.dir).accepted.s01.revision;
  const evidence = { scene: 's01', revision, quote: 'A copied deed.', start: 15 };
  const view = (s: string | null, who: 'author' | 'reader' | 'character' = 'author', person = 'mara', side: 'entering' | 'leaving' = 'leaving') =>
    claimView(p, s, side, who, person);
  const base = { kind: 'belief', subject: 'Lighthouse', predicate: 'keeper', value: 'Brass', holder: 'mara', target: null, certainty: 'believed', effective: null, disclosed: null, supersedes: null };
  const append = (data: Partial<StoryClaim>) => addStoryClaim(store, { ...base, basis: view(null).basis, ...data, evidence });
  await expect(addStoryClaim(store, { ...base, basis: view(null).basis, evidence: { ...evidence, start: undefined } })).rejects.toThrow('exact supporting');
  const old = await append({});
  await append({ holder: 'jory', value: 'Silver' });
  const a = await append({ kind: 'fact', holder: null, value: 'Amber', certainty: 'known' });
  await append({ kind: 'fact', holder: null, value: 'Glass', certainty: 'disputed', disclosed: 's02' });
  const rel = { kind: 'relationship' as const, target: 'jory', predicate: 'trust', value: 'Guarded' };
  const forward = await append(rel);
  const reverse = await append({ ...rel, holder: 'jory', target: 'mara', value: 'Distrustful' });
  await append({ ...rel, effective: 's02', disclosed: 's02', supersedes: forward.id, value: 'Openly trusting' });
  await expect(append({ ...rel, supersedes: reverse.id })).rejects.toThrow('same subject');
  await append({ effective: 's02', disclosed: 's02', supersedes: old.id, value: 'Copper' });
  expect(view(null).rows.filter(c => c.kind === 'belief')).toHaveLength(2);
  expect(view('s01', 'reader').rows.find(c => c.id === a.id)?.conflict).toBe(false);
  expect(view('s02', 'reader').rows.find(c => c.id === a.id)?.conflict).toBe(true);
  expect(view('s02', 'character', 'mara', 'entering').rows.find(c => c.kind === 'belief')?.value).toBe('Brass');
  expect(view('s02', 'character').rows.find(c => c.kind === 'belief')?.value).toBe('Copper');
  expect(view('s04', 'character', 'jory').rows.find(c => c.kind === 'relationship')?.value).toBe('Distrustful');
  const flashback = writer.render(writerContext(p, 's03', null));
  expect(flashback).toContain('Brass'); expect(flashback).not.toContain('Copper'); expect(flashback).not.toContain('Silver');
  expect(flashback).not.toContain('Openly trusting');
  const late = writer.render(writerContext(p, 's04', null));
  expect(late).toContain('Openly trusting'); expect(late).not.toContain('Distrustful'); expect(late).toContain('Copper');
  const history = view('s04', 'character').history.find(c => c.id === old.id)!;
  store.saveProse('s01', 'The revised version tells a different story.', 'author'); store.setSceneStatus('s01', { status: 'approved' });
  await expect(append({ value: 'Outdated' })).rejects.toThrow('approved source changed');
  store.reload();
  const quote = readApprovedRevision(store.dir, history.evidence.revision).passage;
  expect(quote.slice(history.evidence.start, history.evidence.end)).toBe(evidence.quote);
  expect(claimView(store.project, 's04', 'leaving', 'author').history.map(c => c.id)).toContain(old.id);
  fs.unlinkSync(path.join(store.dir, 'edition', 'revisions', revision + '.json'));
  expect(checkSavedRevisions(store.dir)).toContainEqual({ revision, scene: 's01' });
  store.close();
}, 60_000);
