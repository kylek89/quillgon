import { expect, it } from 'vitest';
import { characterProfile, saveCharacterProfile, sceneCharacterVoices, writerContext, type TraitValues } from '@quillgon/core';
import { writer } from '../src/agents/writer/index.js';
import { fixtureEngine } from './helpers.js';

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
