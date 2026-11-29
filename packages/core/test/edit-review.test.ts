import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { approvedEdition, BookLibrary, createArchive, decideEdit, draftRevision, editSource, GraphStore, inspectEdit, listEdits, proposeEdit, restoreArchive } from '../src/index.js';
import { copyFixture } from './helpers.js';

function patch(store: GraphStore, id: string, replacement: string) {
  const { passage,...source } = editSource(store,id);
  return { ...source, original: passage, start: 0, end: passage.length, replacement, reason: 'Keep the speaker consistent.' };
}
const proposal = (groups: { title: string; changes: ReturnType<typeof patch>[] }[]) => ({ title: 'Dialogue pass', origin: 'director', receipts: { model: 'fixture',cost: 0,run: 'run-id' },groups });
async function fixture() {
  const store = GraphStore.open(copyFixture(),{ noIndex: true });
  await store.repo.init(); await store.checkpoint('Start');
  for (const id of ['s01','s02','s03']) store.setSceneStatus(id,{ status: 'draft',lock: 'none' });
  return store;
}
it('accepts and rejects independent groups, checks exact ranges and preserves the original evidence after restore', async () => {
  const store = await fixture();
  const lib = new BookLibrary(fs.mkdtempSync(path.join(os.tmpdir(),'quillgon-op-')));
  const restored = new BookLibrary(fs.mkdtempSync(path.join(os.tmpdir(),'quillgon-op-restore-')));
  try {
    const book = lib.register(store);
    store.saveProse('s01','Stay here. Wait here.','author');
    const all = patch(store,'s01','Hold'), first = { ...all, start: 0,end: 4,original: 'Stay' }, next = { ...all, start: 11,end: 15,original: 'Wait',replacement: 'Stop' };
    await expect(proposeEdit(store,proposal([{ title: 'Overlapping',changes: [first,first] }]))).rejects.toThrow('Overlapping');
    await expect(proposeEdit(store,proposal([{ title: 'Part one',changes: [first] },{ title: 'Part two',changes: [next] }]))).rejects.toThrow('one review group');
    const p = await proposeEdit(store,proposal([{ title: 'Voice',changes: [first,next] },{ title: 'Ending',changes: [patch(store,'s02','Alternate ending.')] }]));
    const unrelated = path.join(store.dir,'personal-notes.md');
    fs.writeFileSync(unrelated,'Notes still being written.');
    const approved = approvedEdition(store.dir);
    const accepted = await decideEdit(store,p.id,p.groups[0].id,{ state: 'accepted',reason: 'Shorter commands.' });
    expect(accepted.groups[0].decision?.state).toBe('accepted');
    expect(store.scene('s01').prose?.body).toBe('Hold here. Stop here.');
    expect(approvedEdition(store.dir)).toEqual(approved);
    const last = (await store.repo.log(1))[0];
    expect((await store.repo.show(last.hash)).files).not.toContain('personal-notes.md');
    expect((await store.repo.log(5)).map(c => c.message)).toContain('Checkpoint author text before Voice');
    await decideEdit(store,p.id,p.groups[1].id,{ state: 'rejected',reason: 'Save for later.' });
    expect(listEdits(store)[0]).toMatchObject({ total: 2,pending: 0 });
    await restoreArchive(restored,createArchive(lib,{ book },'Decision history').bytes);
    const reopened = GraphStore.open(restored.book(book).dir,{ noIndex: true });
    try {
      expect(inspectEdit(reopened,p.id).groups.map(g => g.decision?.state)).toEqual(['accepted','rejected']);
      expect(draftRevision(reopened.dir,first.file,first.revision).passage).toBe(all.original);
    } finally { reopened.close(); }
  } finally { store.close(); lib.close(); restored.close(); }
},60_000);

it('refuses a changed source and keeps an autosave that arrives while committing a reviewed image', async () => {
  const store = await fixture();
  try {
    const e = patch(store,'s01','A reviewed line.'), p = await proposeEdit(store,proposal([{ title: 'Opening',changes: [e] }]));
    const changed = 'The author wrote a different opening.';
    fs.writeFileSync(path.join(store.dir,'scenes/s01/prose.md'),changed);
    await expect(decideEdit(store,p.id,p.groups[0].id,{ state: 'accepted',reason: '' })).rejects.toThrow('source changed');
    expect(inspectEdit(store,p.id).groups[0].decision).toBeNull();
    const fname = 'scenes/s01/prose.md';
    const commit = await store.repo.commitReviewed('Exact reviewed image',[{ file: fname, after: 'Reviewed bytes' }]);
    expect(await store.repo.readAt(commit!,fname)).toBe('Reviewed bytes');
    expect(fs.readFileSync(path.join(store.dir,fname),'utf8')).toBe(changed);
  } finally { store.close(); }
},60_000);

it.each([false,true])('reopens an interrupted two-scene edit after process death with a concurrent edit of %s', async concurrent => {
  const store = await fixture();
  const a = patch(store,'s01','First reviewed scene.'), b = patch(store,'s02','Second reviewed scene.');
  const p = await proposeEdit(store,proposal([{ title: 'Together',changes: [a,b] }]));
  const dir = store.dir; store.close();
  const child = spawnSync(process.execPath,['--import','tsx',fileURLToPath(new URL('./fixtures/interrupted-edit.ts',import.meta.url)),dir,p.id,p.groups[0].id],{ timeout: 30_000,encoding: 'utf8' });
  expect(child.error).toBeUndefined();
  expect(child.stderr).not.toContain('Error:');
  expect(fs.readdirSync(path.join(dir,'.engine/transactions')).some(f => f.endsWith('.json'))).toBe(true);
  const file = path.join(dir,'scenes/s02/prose.md');
  if (concurrent) fs.writeFileSync(file,'An author edit during recovery.');
  const reopened = GraphStore.open(dir,{ noIndex: true });
  try {
    expect(reopened.scene('s01').prose?.body.replace(/\r\n/g,'\n')).toBe(concurrent ? a.original : a.replacement);
    expect(reopened.scene('s02').prose?.body).toBe(concurrent ? 'An author edit during recovery.' : b.replacement);
    expect(inspectEdit(reopened,p.id).groups[0].decision?.state ?? 'pending').toBe(concurrent ? 'pending' : 'accepted');
    if (concurrent) expect(fs.readdirSync(path.join(dir,'operations/recoveries'))).toHaveLength(1);
  } finally { reopened.close(); }
},60_000);
