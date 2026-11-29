import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect,it } from 'vitest';
import { BookLibrary, GraphStore, attachmentList, chatPins, createArchive, importAttachment, linkAttachment,
  originalBytes, pinCurrentSource, readCitation, restoreArchive, saveChatPins, searchAttachments } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { extractAttachment } from '../src/sources.js';
import { exportApproved } from '../src/publication.js';

it('opens a saved span after rewriting, renaming and deleting its scene and the assessed report', () => {
  const store = GraphStore.open(copyFixture(),{ noIndex: true });
  try {
    store.saveProse('s01','She spoke softly. Then she left.','author');
    const ref = pinCurrentSource(store,'scene','s01',4,16);
    expect(readCitation(store,ref)).toMatchObject({ quote: 'spoke softly',state: 'current' });
    store.saveCard({ ...store.scene('s01').card,title: 'A different heading' });
    store.saveProse('s01','She shouted.','author');
    expect(readCitation(store,ref)).toMatchObject({ quote: 'spoke softly',state: 'changed' });
    expect(readCitation(store,ref,true).passage).toBe('She shouted.');
    store.deleteScene('s01');
    expect(readCitation(store,ref)).toMatchObject({ quote: 'spoke softly',state: 'removed' });
    store.writeReport('continuity-check.md','A conflict in the earlier chapter.');
    const report = pinCurrentSource(store,'report','continuity-check.md',2,10);
    fs.unlinkSync(path.join(store.dir,'reports','continuity-check.md'));
    expect(readCitation(store,report)).toMatchObject({ quote: 'conflict',state: 'removed' });
    expect(() => readCitation(store,{ ...report,end: 1000 })).toThrow('outside');
  } finally { store.close(); }
});

it('preserves exact source files, historical text, subject links and independent conversation pins on archive restore', async () => {
  const home = () => fs.mkdtempSync(path.join(os.tmpdir(),'quillgon-source-'));
  const lib = new BookLibrary(home()), dest = new BookLibrary(home()), store = GraphStore.open(copyFixture(),{ noIndex: true });
  try {
    const book = lib.register(store), id = store.order()[0], character = store.scene(id).card.pov;
    const data = Buffer.from('\uFEFFMara heard the cart bell.\r\n\r\nThen the second bell.\r\n');
    const add = async (filename: string, bytes: Buffer, title: string, prev?: { id: string; basis: string }) =>
      importAttachment(store,{ ...(prev ? { id: prev.id,basis: prev.basis } : {}),title,filename,bytes,...await extractAttachment(filename,bytes,'') });
    const first = await add('Interview notes.md',data,'Field interview');
    const [match] = searchAttachments(store,'CART BELL');
    expect(readCitation(store,match.citation).quote).toBe('cart bell');
    const linked = await linkAttachment(store,first.id,{ basis: first.basis,subjects: [{ kind: 'character',id: character }] });
    await saveChatPins(store,'book-director',{ ...chatPins(store,'book-director'),pins: [match.citation] });
    await saveChatPins(store,'draft-two',{ ...chatPins(store,'draft-two'),pins: [match.citation] });
    await saveChatPins(store,'book-director',{ ...chatPins(store,'book-director'),pins: [] });
    const second = await add('Revised notes.txt',Buffer.from('The witness heard three chimes.'),'Later interview',linked);
    expect(attachmentList(store).find(a => a.id === second.id)?.subjects).toEqual([{ kind: 'character',id: character }]);
    expect(readCitation(store,match.citation)).toMatchObject({ quote: 'cart bell',state: 'changed' });
    store.saveProse(id,'The lighthouse has two keepers.','author'); store.setSceneStatus(id,{ status: 'approved' });
    for (const format of ['docx','pdf'] as const) {
      const { bytes } = await exportApproved(store,format);
      const imported = await add('Book.'+format,bytes,'The book');
      expect(readCitation(store,imported.versions[0].citation).passage.replace(/\s+/g,' ')).toContain('The lighthouse has two keepers.');
      expect(originalBytes(store.dir,imported.id,0).bytes).toEqual(bytes);
    }
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6p9WsAAAAASUVORK5CYII=','base64');
    const photo = await extractAttachment('Harbour.png',png,'Mara at the quay.');
    expect(photo).toMatchObject({ extraction: 'description',text: 'Mara at the quay.' });
    await restoreArchive(dest,createArchive(lib,{ book },'Linked sources').bytes);
    const restored = GraphStore.open(dest.book(book).dir,{ noIndex: true });
    try {
      expect(chatPins(restored,'book-director').pins).toEqual([]);
      const pinned = chatPins(restored,'draft-two').pins[0];
      expect(readCitation(restored,pinned)).toMatchObject({ quote: 'cart bell',state: 'changed' });
      expect(originalBytes(restored.dir,first.id,0)).toEqual({ filename: 'Interview notes.md',bytes: data });
      expect(attachmentList(restored).find(a => a.id === first.id)?.subjects).toEqual(linked.subjects);
    } finally { restored.close(); }
  } finally { store.close(); lib.close(); dest.close(); }
},60_000);
