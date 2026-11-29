import { expect, it, vi } from 'vitest';
import { approvedEdition, BookLibrary, characterProfile, createArchive, GraphStore, readApprovedRevision, restoreArchive, saveCharacterProfile, sceneCharacterVoices, writerContext, type TraitValues } from '@quillgon/core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writer } from '../src/agents/writer/index.js';
import { fixtureEngine } from './helpers.js';
import { castStarterVoices, starterVoice } from '@quillgon/core';

it('resolves collisions among starter voices consistently across two orderings of a large cast', () => {
  const ids = Array.from({ length: 180 },(_,i) => 'cast-' + i);
  expect(new Set(ids.map(id => JSON.stringify(starterVoice(id)))).size).toBeLessThan(ids.length);
  const assigned = castStarterVoices(ids);
  expect(new Set([...assigned.values()].map(v => JSON.stringify(v))).size).toBe(ids.length);
  expect(castStarterVoices([...ids].reverse())).toEqual(assigned);
});

it('keeps physical, psychological, and dialogue changes attached to the right moment in story time', async () => {
  const { store, engine } = await fixtureEngine();
  // Manuscript order has s01 before s02. The second scene is a flashback.
  store.saveTimeline({ events: ['s02', 's01', 's03'].map((s, i) => ({ id: 'event-' + s, when: 'day-0' + (i + 1), description: s, scenes: [s], placement: { occurs_in: s, disclosed_in: s } })) });
  const [actor, other] = [...store.project.characters.keys()];
  const set = (id: string, scene: string | undefined, traits: TraitValues, reason = '') =>
    saveCharacterProfile(store, id, scene, { basis: characterProfile(store.project, id, scene).basis, traits, reason });
  await set(actor, undefined, { height: '5 ft 8 in', movement: 'Quick, even steps.', coping: 'Counts breaths.', rhythm: 'Answers in clipped pairs.', sample_lines: 'Two left. Your move.' });
  await set(other, undefined, { diction: 'Speaks in precise legal terms.', fears: 'The sealed verdict.', sample_lines: 'On whose authority?' });
  const stale = characterProfile(store.project, actor, 's01').basis;
  await set(actor, 's01', { movement: 'Favors the left ankle.', coping: 'Asks for help.', rhythm: 'Pauses before replying.', sample_lines: 'Give me a moment.' }, 'The fall changes how they carry themselves.');
  await expect(saveCharacterProfile(store, actor, 's01', { basis: stale, traits: { height: '6 ft' }, reason: '' })).rejects.toThrow('changed');
  store.reload();
  const flashback = characterProfile(store.project, actor, 's02');
  expect(flashback.leaving.movement).toBe('Quick, even steps.');
  const pivot = characterProfile(store.project, actor, 's01');
  expect(pivot.entering.coping).toBe('Counts breaths.');
  expect(pivot.leaving.coping).toBe('Asks for help.');
  const later = characterProfile(store.project, actor, 's03');
  expect(later.entering.height).toBe('5 ft 8 in');
  expect(later.entering.rhythm).toBe('Pauses before replying.');
  expect(later.changes[0].reason).toContain('fall');
  for (const scene of ['s01', 's02', 's03']) {
    const card = store.scene(scene).card;
    store.saveCard({ ...card, pov: actor, characters: [actor, other], beats: ['The first person looks up', 'The second crosses the room'] });
  }
  store.updateBook({ pov_mode: 'third-limited' });
  const earlyPrompt = writer.render(writerContext(store.project, 's02', null));
  expect(earlyPrompt).toContain('Quick, even steps.');
  expect(earlyPrompt).not.toContain('Favors the left ankle.');
  const turningPrompt = writer.render(writerContext(store.project, 's01', null));
  expect(turningPrompt).toContain('Change during this scene');
  const lateContext = writerContext(store.project, 's03', null);
  const latePrompt = writer.render(lateContext);
  for (const text of ['5 ft 8 in', 'Favors the left ankle.', 'Asks for help.', 'Pauses before replying.', 'Speaks in precise legal terms.']) expect(latePrompt).toContain(text);
  expect(latePrompt).not.toContain('The sealed verdict.');
  const prose = (await engine.agents.write(lateContext)).prose;
  expect(prose).toContain('Give me a moment.');
  expect(prose).toContain('On whose authority?');
  expect(prose).not.toContain('Two left. Your move.');
  const reviser = vi.spyOn(engine.agents, 'reviseProse');
  await engine.pipeline.regenerate('s03', 'minimal');
  const direction = reviser.mock.calls[0][0];
  expect(direction.voices.find(v => v.character === actor)?.voice.sample_lines).toEqual(['Give me a moment.']);
  expect(direction.character_profiles?.find(c => c.character === actor)?.details).toContain('Favors the left ankle.');
  expect(JSON.stringify(direction.character_profiles)).not.toContain('The sealed verdict.');
  await set(actor, 's01', {});
  expect(characterProfile(store.project, actor, 's03').entering.coping).toBe('Counts breaths.');
});

it('assigns distinct editable starting voices to blank fictional profiles and preserves existing author examples', async () => {
  const { store } = await fixtureEngine();
  const ids = ['new-a', 'new-b', 'new-c'];
  for (const id of ids) store.saveCharacter({ bio: { id, name: id } });
  const sheets = sceneCharacterVoices(store.project, 's01', ids);
  expect(new Set(sheets.map(s => JSON.stringify(s.voice.style))).size).toBe(ids.length);
  for (const sheet of sheets) expect(sheet.voice.style?.rhythm).toBeTruthy();
  const before = store.project.characters.get('mara')!.voice;
  expect(sceneCharacterVoices(store.project, 's01', ['mara'])[0].voice.sample_lines).toEqual(before.sample_lines);
  store.updateBook({ kind: 'memoir' });
  expect(sceneCharacterVoices(store.project, 's01', ids).every(s => !s.voice.style)).toBe(true);
});

it('expires one trait independently and carries reviewed character evidence through two forks and a standalone restore', async () => {
  const { store } = await fixtureEngine();
  const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-character-fork-'));
  const library = new BookLibrary(home()), fresh = new BookLibrary(home());
  const original = library.register(store), id = 'mara';
  const set = (s: GraphStore, scene: string | undefined, traits: TraitValues, extra: object = {}) =>
    saveCharacterProfile(s, id, scene, { basis: characterProfile(s.project, id, scene).basis, traits, ...extra });
  await set(store, undefined, { rhythm: 'Two clipped clauses.', movement: 'Steady stride.' });
  const passage = 'Mara rested her weight on the rail. “Give me a moment.”';
  store.saveProse('s02', passage, 'author'); store.setSceneStatus('s02', { status: 'approved' });
  const ref = approvedEdition(store.dir).accepted.s02.revision;
  await set(store, 's02', { rhythm: 'Careful questions.', movement: 'Leans to the right.' }, {
    until: { rhythm: 's04' }, quotes: { movement: 'Mara rested her weight on the rail.' },
  });
  await expect(set(store, 's02', { rhythm: 'Wait.' }, { until: { rhythm: 's01' } })).rejects.toThrow('after');
  store.saveProse('s02', 'A different working version.', 'author');
  const first = await library.fork(original, 'First alternate'), second = await library.fork(first, 'Second alternate');
  await set(store, undefined, { rhythm: 'A subsequent change in the original.' });
  await restoreArchive(fresh, createArchive(library, { book: second }, 'Standalone alternate').bytes);
  const fork = GraphStore.open(fresh.book(second).dir, { noIndex: true });
  try {
    expect(fresh.view().books).toHaveLength(1);
    expect(characterProfile(fork.project, id, 's01').entering.rhythm).toBe('Two clipped clauses.');
    expect(characterProfile(fork.project, id, 's03').entering.rhythm).toBe('Careful questions.');
    expect(characterProfile(fork.project, id, 's04').entering).toMatchObject({ rhythm: 'Two clipped clauses.', movement: 'Leans to the right.' });
    const evidence = characterProfile(fork.project, id, 's02').current?.evidence?.movement;
    expect(evidence?.revision).toBe(ref);
    expect(readApprovedRevision(fork.dir, ref).passage.slice(evidence!.start, evidence!.end)).toBe(evidence?.quote);
    expect(fork.scene('s02').prose?.body).toBe('A different working version.');
  } finally { fork.close(); library.close(); fresh.close(); }
}, 60_000);
