import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect,it } from 'vitest';
import { BookLibrary,GraphStore,attachmentSubjects,createArchive,editWorld,pinCurrentSource,readCitation,restoreArchive,visibleWorld,worldCatalog } from '../src/index.js';
import { copyFixture } from './helpers.js';

it('creates typed, searchable and citable world materials; validates boundaries and keeps sidebar review separate',async () => {
  const home = () => fs.mkdtempSync(path.join(os.tmpdir(),'world-book-'));
  const store = GraphStore.open(copyFixture(),{ noIndex: true }), lib = new BookLibrary(home()), restore = new BookLibrary(home());
  try {
    const book = lib.register(store);
    const edit = (change: object) => editWorld(store,{ basis: worldCatalog(store.dir).basis,...change });
    await edit({ action: 'type',type: { id: 'factions',title: 'Factions',fields: [{ key: 'members',label: 'Members',kind: 'number',required: true }] } });
    const entry = { id: 'dock-guild',title: 'Dock guild',type: 'factions',aliases: ['The Seven'],relations: [{ kind: 'character',id: 'mara',label: 'Treasurer' }],
      effective: 's01',disclosed: 's03',values: { members: 7 } };
    await expect(edit({ action: 'entry',entry: { ...entry,values: { members: 'seven' } } })).rejects.toThrow('Members');
    await edit({ action: 'entry',entry });
    expect(visibleWorld(store,'s02')).toHaveLength(0);expect(visibleWorld(store,'s03')[0].aliases).toEqual(['The Seven']);
    const source = pinCurrentSource(store,'world','dock-guild');
    await edit({ action: 'entry',entry: { ...entry,title: 'Guild of Mariners',values: { members: 9 } } });
    expect(readCitation(store,source)).toMatchObject({ state: 'changed',title: 'Dock guild' });
    expect(readCitation(store,source).quote).toContain('Members · 7');
    expect(attachmentSubjects(store)).toContainEqual({ kind: 'world',id: 'dock-guild',title: 'Guild of Mariners' });
    const proposed = await edit({ action: 'propose-navigation',type: 'factions',sidebar: true,origin: 'director',reason: 'Keep the two guilds handy.' });
    expect(proposed.types[0].sidebar).toBe(false);
    await edit({ action: 'decide-navigation',id: proposed.navigation[0].id,accept: true });
    await restoreArchive(restore,createArchive(lib,{ book },'Materials').bytes);
    const opened = GraphStore.open(restore.book(book).dir,{ noIndex: true });
    try { expect(worldCatalog(opened.dir).types[0].sidebar).toBe(true);expect(readCitation(opened,source).quote).toContain('The Seven'); }
    finally { opened.close(); }
  } finally { store.close();lib.close();restore.close(); }
});
