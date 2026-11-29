import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { acceptExploration, approvedEdition, characterProfile, directBook, Engine, explorationSource, GraphStore, readApprovedRevision,
  saveCharacterProfile, saveExploration, sceneApproval, setStoryStart, writerContext } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { OfflineSuite } from '../src/offline.js';
import { exportApproved } from '../../server/src/publication.js';

it('keeps a later experiment outside the manuscript, freezes the entering cast, and requires review after a source changes', async () => {
  const store = GraphStore.open(copyFixture(),{ noIndex: true });
  try {
    const scene = 's08';
    for (const id of ['s01',scene]) {
      store.saveCard({ ...store.scene(id).card,status: 'draft',lock: 'none',pov: 'mara',characters: ['mara'] });
      store.saveProse(id,id === scene ? 'The accepted landing.' : 'She put down the letter.','author');
      store.setSceneStatus(id,{ status: 'approved' });
    }
    const v = sceneApproval(store,scene);
    const form = await setStoryStart(store,scene,{ scope: 'book',basis: v.basis,policy: { mode: 'opening',facts: 'The ferry is still running.' } });
    expect(form.start).toMatchObject({ scope: 'book',from: null,pov: 'mara',policy: { mode: 'opening' } });
    expect(writerContext(store.project,scene,null)).toMatchObject({ previous_prose: null,story_so_far: 'The ferry is still running.',recent_cards: [],similar_scenes: [] });
    const provisional = await saveExploration(store,scene,{ title: 'A different landing',passage: 'The untried yellow ferry.',basis: form.basis });
    const draft = provisional.alternatives[0], source = explorationSource(store,scene,draft.id);
    expect(source.passage).toBe(draft.passage);
    expect(source.start?.enteringCast[0].id).toBe('mara');
    const first = await exportApproved(store,'md');
    expect(first.bytes.toString()).toContain('The accepted landing.');
    expect(first.bytes.toString()).not.toContain('untried yellow ferry');
    expect(store.scene(scene).prose?.body).toBe('The accepted landing.');
    await saveCharacterProfile(store,'mara',undefined,{ basis: characterProfile(store.project,'mara').basis,traits: { rhythm: 'Stop after each verb.' } });
    await expect(acceptExploration(store,scene,draft.id,draft.candidate)).rejects.toThrow('starting evidence changed');
    expect(explorationSource(store,scene,draft.id)).toEqual(source);
    const raised = await saveExploration(store,scene,{ id: draft.id,previous: draft.candidate,title: draft.title,passage: draft.passage,basis: sceneApproval(store,scene).basis });
    const updated = raised.alternatives[0];
    const accepted = await acceptExploration(store,scene,draft.id,updated.candidate);
    expect(accepted.approved?.record.start?.enteringCast[0].traits.rhythm).toBe('Stop after each verb.');
    expect(accepted.approved?.revision).toBe(updated.candidate);
    expect((await exportApproved(store,'md')).bytes.toString()).toContain(draft.passage);
    const opened = GraphStore.open(store.dir,{ noIndex: true });
    try { expect(sceneApproval(opened,scene).alternatives[0].accepted).toBe(updated.candidate); } finally { opened.close(); }
  } finally { store.close(); }
});

it('gives a flashback its approved handoff, excludes later turns even in the same file and honors source permissions', async () => {
  const store = GraphStore.open(copyFixture(),{ noIndex: true }), suite = new OfflineSuite(), engine = new Engine(store,suite);
  try {
    store.saveTimeline({ events: [] });
    for (const [id,date,body] of [['s01','Day 2','She put down the letter.'],['s02','Day 10','FUTURE CONFESSION.'],['s03','Day 4','She looked. PRIVATE ENDING.']]) {
      store.saveCard({ ...store.scene(id).card,story_time: { start: date },pov: 'mara',lock: 'none',status: 'draft' });
      store.saveProse(id,body,'author');
      store.setSceneStatus(id,{ status: 'approved' });
    }
    store.saveProse('s01','UNREVIEWED CHANGE.','author');
    const active = await setStoryStart(store,'s03',{ scope: 'scene',basis: sceneApproval(store,'s03').basis,policy: { mode: 'named',entering: 's01',facts: 'She knows the dock.' } });
    expect(active.start.from?.revision).toBe(approvedEdition(store.dir).accepted.s01.revision);
    expect(readApprovedRevision(store.dir,active.start.from!.revision).passage).toBe('She put down the letter.');
    await expect(setStoryStart(store,'s03',{ scope: 'scene',basis: active.basis,policy: { mode: 'named',entering: 's02' } })).rejects.toThrow('earlier approved');
    const observed = vi.spyOn(suite,'direct');
    const trace = { run: 'example',current: () => ({ call: 1,model: 'offline' }) };
    await directBook(engine,{ id: randomUUID(),mode: 'discuss',message: 'PRIVATE LATE QUESTION',targets: [{ scene: 's03' }] },trace);
    await directBook(engine,{ id: randomUUID(),mode: 'continue',message: 'Continue at this point.',targets: [{ scene: 's03',start: 10 }] },trace);
    const prompt = JSON.stringify(observed.mock.calls.at(-1)![0]);
    expect(prompt).toContain('put down the letter'); expect(prompt).toContain('knows the dock');
    for (const excluded of ['PRIVATE LATE QUESTION','FUTURE CONFESSION','PRIVATE ENDING','UNREVIEWED CHANGE']) expect(prompt).not.toContain(excluded);
    await setStoryStart(store,'s03',{ scope: 'scene',basis: active.basis,policy: { mode: 'previous',usePassage: false,useCharacters: false } });
    expect(writerContext(store.project,'s03',null)).toMatchObject({ previous_prose: null,voices: [] });
  } finally { store.close(); }
});
