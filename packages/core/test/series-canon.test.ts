import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { expect,it } from 'vitest';
import { BookLibrary,GraphStore,createArchive,restoreArchive,seriesSource,seriesWorkspace,seriesPassage,seriesRipples,editSeriesCanon,eligibleSeries,contextPreview,
  checkSavedSources,importAttachment,saveRestorePoint,repairRevision,originalBytes,savedSource } from '../src/index.js';
import { copyFixture } from './helpers.js';

const home = () => fs.mkdtempSync(path.join(os.tmpdir(),'series-canon-'));
it('keeps accepted source words through a retcon and series transfer, restricting prequels and viewpoint knowledge',async () => {
  const lib = new BookLibrary(home()), restored = new BookLibrary(home());
  const first = GraphStore.open(copyFixture(),{noIndex:true}), second = GraphStore.open(copyFixture(),{noIndex:true});
  try {
    const a = lib.register(first),b = lib.register(second),series = lib.createSeries('Harbour novels');
    lib.apply(lib.preview(a,series,0));lib.apply(lib.preview(b,series,1));
    for (const s of [first,second]) {await s.repo.init();await s.checkpoint('Initial volumes');}
    first.saveProse('s01','The guild has seven members. The next paragraph stays private.','author');first.setSceneStatus('s01',{status:'approved'});
    first.saveProse('s02','The flood has a secret cause.','author');first.setSceneStatus('s02',{status:'approved'});
    const src = seriesSource(lib,b,a), entity = {kind:'character',id:'mara'};
    const save = (c:object) => editSeriesCanon(lib,b,{...c,basis:seriesWorkspace(lib,b).basis});
    const link = {action:'link',volume:a,scene:'s01',edition:src.edition,start:0,end:28,sourceEntity:entity,local:entity,disclosed:'s01',known:['mara']};
    expect(() => save(link)).toThrow(/exposure/);
    save({action:'grant',volume:a,edition:src.edition,through:'s01'});
    expect(() => save({...link,scene:'s02'})).toThrow(/exposure/);
    const item = save(link).entries[0];
    expect(eligibleSeries(second,'s01','reader')).toEqual([]);
    expect(eligibleSeries(second,'s02','pov').map(e => e.shared)).toEqual([item.shared]);
    const retrieve = () => contextPreview(second,{query:'guild',policy:{scene:'s02',perspective:'pov',edition:'approved',sources:['series'],budget:80}});
    const citation = retrieve().slots[0].citation;
    expect(savedSource(second.dir,citation).passage).toBe('The guild has seven members.');
    first.saveProse('s01','Nine guild members answered.','author');first.setSceneStatus('s01',{status:'approved'});
    expect(seriesRipples(lib,b)).toEqual([]);save({action:'ripple',enabled:true});
    const change = seriesRipples(lib,b)[0];expect(change.oldQuote).toBe('The guild has seven members.');
    save({action:'decide',id:item.id,revision:change.revision,choice:'keep',note:'The sequel was published with seven.'});
    expect(seriesPassage(lib,b,a,src.edition,'s01').passage).toContain('seven');
    expect(savedSource(second.dir,retrieve().slots[0].citation).passage).toBe('The guild has seven members.');
    save({action:'revoke',volume:a});expect(retrieve().slots).toEqual([]);
    save({action:'grant',volume:a,edition:src.edition,through:'s01'});
    const { bytes } = createArchive(lib,{series},'Two published volumes');
    const records = await restoreArchive(restored,bytes);
    expect(records).toHaveLength(2);
    expect(seriesWorkspace(restored,b).entries[0].shared).toBe(item.shared);
    expect(seriesWorkspace(restored,b).evidence[0].quote).toBe('The guild has seven members.');
    lib.apply(lib.preview(b,series,0));
    expect(eligibleSeries(second,'s02','reader')).toEqual([]);expect(() => seriesSource(lib,b,a)).toThrow(/earlier/);
    expect(savedSource(second.dir,citation).passage).toContain('seven');
  } finally {first.close();second.close();lib.close();restored.close();}
},60000);
it('repairs missing historical attachment bytes and damaged extracted words while retaining the replacement',async () => {
  const lib = new BookLibrary(home()), s = GraphStore.open(copyFixture(),{noIndex:true});
  try {
    const book=lib.register(s);await s.repo.init();await s.checkpoint('Original');
    const source={filename:'letter.txt',title:'Letter',bytes:Buffer.from('Seven members.'),format:'txt',text:'Seven members.',extraction:'text' as const};
    const initial=await importAttachment(s,source),v=initial.versions[0];
    const point=saveRestorePoint(lib,{book},'With original letter');
    await importAttachment(s,{...source,id:initial.id,basis:initial.basis,text:'Nine members.',bytes:Buffer.from('Nine members.')});
    fs.unlinkSync(path.join(s.dir,'sources','objects',v.object));fs.writeFileSync(path.join(s.dir,'sources','revisions',v.citation.revision+'.json'),'{}');
    const damaged=checkSavedSources(s.dir);expect(damaged.map(r=>r.kind).sort()).toEqual(['original','source']);
    for(const r of damaged) repairRevision(lib,book,point.id,r.revision,r.kind);
    expect(checkSavedSources(s.dir)).toEqual([]);expect(originalBytes(s.dir,initial.id,0).bytes.toString()).toBe('Seven members.');
    expect(originalBytes(s.dir,initial.id,1).bytes.toString()).toBe('Nine members.');expect(savedSource(s.dir,v.citation).passage).toBe('Seven members.');
  } finally {s.close();lib.close();}
});
