import { expect, it } from 'vitest';
import { adoptEncounter, cardHash, configureEncounters, designateEncounter, encounterCoverage, encounterDraft, proposeEncounter, reviewEncounterDraft, writerContext } from '@quillgon/core';
import { approvedEdition, readApprovedRevision } from '@quillgon/core';
import { writer } from '../src/agents/writer/index.js';
import { fixtureEngine } from './helpers.js';

const settings = { enabled: true, interval: 2, explicitness: 'Fade to black', boundaries: 'End at the doorway.' };
const request = { chapter: 'second-homecoming', direction: 'Bring the secret to light.', goals: [{ character: 'mara', goal: 'Gain trust.' }] };

it('plans in the second recurring chapter, carries its purpose to the writer and reviews the resulting draft', async () => {
  const { store, engine } = await fixtureEngine();
  store.saveStructure({ acts: [
    { id: 'opening', chapters: [{ id: 'a', title: 'Homecoming', scenes: ['s01'] }] },
    { id: 'later', chapters: [{ id: request.chapter, title: 'Homecoming', scenes: [] }, { id: 'c', title: 'Afterwards', scenes: ['s12'] }] },
  ] });
  await expect(proposeEncounter(engine, request)).rejects.toThrow('Enable');
  await configureEncounters(engine, settings);
  const proposal = await proposeEncounter(engine, request);
  expect(proposal.options.alternatives).toHaveLength(2);
  expect(encounterCoverage(store.project).windows.map(w => w.scenes)).toEqual([[], []]);
  const adopt = { chapter: request.chapter, proposal: proposal.id, choice: 1, reason: 'Save the revelation for later.' };
  const { id } = await adoptEncounter(engine, adopt);
  await expect(adoptEncounter(engine, adopt)).rejects.toThrow('already adopted');
  store.reload();
  expect(store.project.structure.acts[0].chapters[0].scenes).toEqual(['s01']);
  expect(store.project.structure.acts[1].chapters[0].scenes).toEqual([id]);
  expect(encounterCoverage(store.project).windows.map(w => w.scenes)).toEqual([[id], [id]]);
  const prompt = writer.render(writerContext(store.project, id, null));
  for (const text of [adopt.reason, settings.explicitness, settings.boundaries, request.goals[0].goal, proposal.options.alternatives[1].purpose, proposal.options.alternatives[1].turn]) expect(prompt).toContain(text);
  await engine.pipeline.writeScene(id, { style: false });
  const draft = encounterDraft(engine, id)!;
  expect(draft.passage.length).toBeGreaterThan(0);
  engine.pipeline.approve([id]);
  const accepted = approvedEdition(store.dir).accepted[id];
  expect(accepted.revision).toBe(draft.approval);
  await reviewEncounterDraft(engine, id, { basis: draft.basis, observation: 'The two characters kept their promise.' });
  expect(encounterDraft(engine, id)?.current).toBe(true);
  store.saveProse(id, draft.passage + ' The letter arrived.', 'author');
  expect(encounterDraft(engine, id)?.current).toBe(false);
  await expect(reviewEncounterDraft(engine, id, { basis: draft.basis, observation: 'Old review' })).rejects.toThrow('changed');
  const base = cardHash(store.scene(id).card);
  await designateEncounter(engine, id, { base, plan: null });
  expect(encounterCoverage(store.project).windows.map(w => w.scenes)).toEqual([[], []]);
  store.reload();
  expect(encounterCoverage(store.project).approvedWindows.map(w => w.scenes)).toEqual([[id], [id]]);
  const approved = readApprovedRevision(store.dir, accepted.revision);
  expect(approved.passage).toBe(draft.passage);
  expect(approved.card.encounter?.reason).toBe(adopt.reason);
  expect(approved.chapter).toBe(request.chapter);
  expect(store.scene(id).prose?.body).not.toBe(approved.passage);
  await expect(designateEncounter(engine, id, { base, plan: null })).rejects.toThrow('changed');
  const unplaced = store.scene('s02').card;
  await designateEncounter(engine, unplaced.id, { base: cardHash(unplaced), plan: { purpose: 'They agree to wait.', goals: [], reason: '' } });
  expect(encounterCoverage(store.project).unplaced).toContain(unplaced.id);
  expect(encounterCoverage(store.project).windows.every(w => w.scenes.length === 0)).toBe(true);
});

it('rejects outdated chapter proposals and keeps planning disabled for life stories', async () => {
  const { engine, store } = await fixtureEngine();
  await configureEncounters(engine, settings);
  const structure = structuredClone(store.project.structure);
  const chapter = structure.acts[0].chapters[0];
  const saved = await proposeEncounter(engine, { ...request, chapter: chapter.id });
  chapter.title += ' revised';
  store.saveStructure(structure);
  const before = store.project.scenes.size;
  await expect(adoptEncounter(engine, { chapter: chapter.id, proposal: saved.id, choice: 0, reason: 'Trust.' })).rejects.toThrow('changed');
  expect(store.project.scenes.size).toBe(before);
  store.updateBook({ kind: 'memoir' });
  await expect(configureEncounters(engine, settings)).rejects.toThrow('novels');
  await expect(proposeEncounter(engine, { ...request, chapter: chapter.id })).rejects.toThrow('Enable');
});
