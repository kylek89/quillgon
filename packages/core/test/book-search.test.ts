import { expect,it } from 'vitest';
import { findInBook,GraphStore,readCitation } from '../src/index.js';
import { copyFixture } from './helpers.js';

it('keeps ambiguous aliases and repeated chapters distinct, and reopens exact search results after rewrites',async () => {
  const s = GraphStore.open(copyFixture(),{ noIndex: true });
  try {
    for (const id of ['mara','jory']) s.saveCharacter({ bio: { ...s.project.characters.get(id)!.bio,aliases: ['The Witness'] } });
    const names = await findInBook(s,'The Witness','character');
    expect(names.map(n => n.route?.id).sort()).toEqual(['jory','mara']);
    const outline = structuredClone(s.project.structure);
    outline.acts.flatMap(a => a.chapters).slice(0,2).forEach(c => { c.title = 'Wake'; });s.saveStructure(outline);
    const chapters = await findInBook(s,'Wake','chapter');
    expect(new Set(chapters.map(c => c.route?.id)).size).toBe(2);
    s.saveProse('s01','The witness held a blue ribbon.','author');
    const found = (await findInBook(s,'blue ribbon','scene'))[0];
    expect(found.route?.id).toBe('s01');
    s.saveProse('s01','The ribbon was red.','author');
    expect(readCitation(s,found.citation!)).toMatchObject({ quote: 'blue ribbon',state: 'changed' });
    expect((await findInBook(s,'Scene 2','scene')).some(h => h.route?.id === 's02')).toBe(true);
    expect((await findInBook(s,'dictation','setting'))[0].route?.id).toBe('voice');
  } finally { s.close(); }
});
