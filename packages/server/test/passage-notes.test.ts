import { randomUUID } from 'node:crypto';
import { expect,it } from 'vitest';
import { GraphStore,passageNotes,readCitation,sceneAuthorship,updatePassageNote,writePassageNote } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { exportApproved,publicationForm,savePublicationSettings } from '../src/publication.js';

it('reopens a resolved annotation at the exact prior text and exports approved passage origins after a later change',async () => {
  const store = GraphStore.open(copyFixture(),{ noIndex: true });
  try {
    if (!store.book.book_id) store.updateBook({ book_id: randomUUID() });
    const scene = 'new-letter', base = store.scene('s01');
    store.saveCard({ ...base.card,id: scene,title: 'Three hands',lock: 'none',status: 'draft' });
    const structure = structuredClone(store.project.structure);
    structure.acts[0].chapters[0].scenes.unshift(scene); store.saveStructure(structure);
    store.importScene(scene,'Original.txt',Buffer.from('The letter stayed.','utf8'));
    store.saveProse(scene,'The letter stayed. My own words.','author');
    const first = passageNotes(store,scene), start = first.text.indexOf('own');
    const annotated = await writePassageNote(store,scene,{ revision: first.source.revision,start,end: start+3,text: 'Whose voice is this?' });
    store.saveProse(scene,'The letter stayed. My own words. The model revised this sentence.','generated');
    const later = passageNotes(store,scene), n = later.notes[0];
    expect(n.stale).toBe(true); expect(n.quote).toBe('own');
    expect(readCitation(store,n.anchor).passage).toBe(first.text);
    const done = await updatePassageNote(store,scene,n.id,{ basis: annotated.notes[0].basis,state: 'resolved' });
    expect((await updatePassageNote(store,scene,n.id,{ basis: done.notes[0].basis,state: 'open' })).notes[0].history.map(v => v.state)).toEqual(['open','resolved','open']);
    const bodies = Object.fromEntries(later.authorship.map(a => [a.by,later.text.slice(a.start,a.end).trim()]));
    expect(bodies).toMatchObject({ imported: 'The letter stayed.',author: 'My own words.',revised: 'The model revised this sentence.' });
    store.setSceneStatus(scene,{ status: 'approved' });
    const copy = store.copyScene(scene,'Other ending',true);
    expect(sceneAuthorship(store.dir,copy,store.scene(copy).prose!.body)).toEqual(later.authorship);
    store.saveProse(scene,'Later private words.','author');
    const saved = publicationForm(store);
    await savePublicationSettings(store,{ basis: saved.basis,metadata: { ...saved.metadata,passageDisclosure: true } });
    const out = (await exportApproved(store,'md')).bytes.toString();
    expect(out).toContain('Passage authorship'); expect(out).toContain('imported ·'); expect(out).toContain('revised ·');
    expect(out).not.toContain('Later private words.');
    const fresh = 'new-generated'; store.saveCard({ ...base.card,id: fresh });
    store.saveProse(fresh,'A first generated passage.','generated');
    expect(passageNotes(store,fresh).authorship[0].by).toBe('generated');
  } finally { store.close(); }
});
