import { expect, it } from 'vitest';
import { approvedEdition, GraphStore, readApprovedRevision, saveStoryEvent, setSceneTime, storyLedger, writerContext } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';

it('keeps an off-page event, a later disclosure and two characters’ knowledge independent across a flashback', async () => {
  const store = GraphStore.open(copyFixture(), { memoryIndex: true });
  store.saveTimeline({ events: [] });
  const p = store.project;
  const date = (id: string, start: string, end = '') => setSceneTime(store, id, {
    basis: storyLedger(p).scenes.find(s => s.id === id)!.basis, time: { start, end },
  });
  await date('s01', 'Day 2', 'Day 3'); await date('s02', 'Day 10'); await date('s03', 'Day 4');
  await expect(date('s03', 'Day 4', 'Day 2')).rejects.toThrow('end');
  for (const id of ['s01', 's02', 's03']) store.saveCard({ ...store.scene(id).card, pov: 'mara' });
  store.saveProse('s01', 'Mara put the red key away.', 'author');
  store.setSceneStatus('s01', { status: 'approved' });
  const revision = approvedEdition(store.dir).accepted.s01.revision;
  store.saveProse('s01', 'An unaccepted blue key replaced it.', 'author');
  store.saveProse('s02', 'The Day 10 confession reveals everything.', 'author');
  const placement = { occurs_in: null, disclosed_in: 's02', learned_in: { mara: 's01', jory: 's02' } };
  const id = await saveStoryEvent(store, { when: 'Day 1', description: 'Someone copied the key.', placement, source: 's01' });
  const lookup = (scene: string, actor: string) => storyLedger(p, scene, actor).events.find(e => e.id === id)!;
  const early = lookup('s01', 'mara');
  expect(early).toMatchObject({ occurred: true, disclosed: false, known: true });
  expect(lookup('s03', 'jory')).toMatchObject({ occurred: true, disclosed: true, known: false });
  expect(writerContext(p, 's01', null).timeline_events).toBeUndefined();
  expect(early.placement?.evidence?.revision).toBe(revision);
  const writer = writerContext(p, 's03', store.index);
  expect(writer.previous_prose).toBe('Mara put the red key away.');
  expect(writer.timeline_events).toEqual([{ description: 'Someone copied the key.', learns_here: false }]);
  expect(writer.recent_cards.map(c => c.id)).toEqual(['s01']);
  expect(JSON.stringify(writer)).not.toContain('The Day 10 confession');
  await saveStoryEvent(store, { id, basis: early.basis, when: early.when, description: early.description, placement: { ...placement, disclosed_in: 's03' } });
  expect(lookup('s02', 'jory')).toMatchObject({ when: 'Day 1', occurred: true, disclosed: false, known: true });
  expect(readApprovedRevision(store.dir, revision).passage).toBe('Mara put the red key away.');
  await expect(saveStoryEvent(store, { id, basis: early.basis, when: 'Day 2', description: early.description, placement })).rejects.toThrow('changed');
  store.reload();
  expect(storyLedger(store.project).events.find(e => e.id === id)?.placement?.evidence?.revision).toBe(revision);
  store.close();
});
