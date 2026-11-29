import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect,it,vi } from 'vitest';
import { assignContext,contextPreview,directBook,Engine,getContext,GraphStore,LocalEmbedder,saveContext,writerContext,writerRetrieval } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { OfflineSuite } from '../src/offline.js';

it('filters first, respects source exclusions, re-evaluates retcons, replays the original words and falls back on lexical ranking',async () => {
  const store = GraphStore.open(copyFixture(),{ memoryIndex:true }),suite = new OfflineSuite(),engine = new Engine(store,suite);
  try {
    store.saveTimeline({ events:[] });
    for (const [id,date,pov,body] of [['s01','Day 1','mara','Private letter under the oak.'],['s02','Day 8','mara','The future confession.'],['s03','Day 2','jory','An unseen private memory.'],['s04','Day 3','mara','A flashback begins.']]) {
      store.saveCard({ ...store.scene(id).card,story_time:{ start:date },pov,lock:'none',status:'draft' });
      store.saveProse(id,body,'author');store.setSceneStatus(id,{ status:'approved' });
    }
    const query = 'letter under the oak', policy = { scene:'s04',perspective:'pov',edition:'approved',budget:40,
      sources:['approved'],pins:['s01','s02','s03'].map(key => ({ kind:'approved',key })) };
    const saved = await saveContext(store,{ query,policy });
    expect(saved.used).toBeLessThanOrEqual(40);expect(saved.slots.map(s => s.citation.key)).toEqual(['s01']);
    expect(saved.slots[0].reason).toContain('Pinned');
    expect(contextPreview(store,{ query,policy:{ ...policy,exclude:[{ kind:'approved',key:'s01' }] } }).slots).toEqual([]);
    await assignContext(store,saved.id,{ previous:null,use:true });
    store.saveProse('s01','A letter now rests in a drawer.','author');
    const before = await writerRetrieval(store,'s04',writerContext(store.project,'s04',store.index));
    expect(JSON.stringify(before.context_sources)).toContain('under the oak');
    store.setSceneStatus('s01',{ status:'approved' });
    const changed = await writerRetrieval(store,'s04',writerContext(store.project,'s04',store.index));
    expect(JSON.stringify(changed.context_sources)).toContain('in a drawer');expect(getContext(store,saved.id).passages[0]).toContain('under the oak');
    const seen = vi.spyOn(suite,'direct');
    await directBook(engine,{ id:randomUUID(),mode:'discuss',message:'What does she know?',context:saved.id,targets:[{ scene:'s04' }] },
      { run:'fixture',current:() => ({ call:1,model:'offline' }) });
    expect(JSON.stringify(seen.mock.calls[0][0])).toContain('in a drawer');
    for (const t of ['future confession','unseen private memory','under the oak']) expect(JSON.stringify(seen.mock.calls[0][0])).not.toContain(t);
    const broken = vi.spyOn(LocalEmbedder.prototype,'embedOne').mockImplementation(() => { throw new Error('device embedding unavailable'); });
    try { expect(contextPreview(store,{ query,policy })).toMatchObject({ ranking:'lexical',slots:[{ citation:{ key:'s01' } }] }); } finally { broken.mockRestore(); }
  } finally { store.close(); }
});
it('rebuilds damaged derived vectors, relation and fact tables, and a corrupt SQLite file while preserving another book',() => {
  const dir = copyFixture(),another = copyFixture(), first = GraphStore.open(dir),other = GraphStore.open(another);
  const expected = first.index!.snapshot(), untouched = other.index!.snapshot();
  first.index!.db.prepare('UPDATE embeddings SET vector=? WHERE scene_id=?').run('broken','s01');
  first.index!.db.exec('DELETE FROM facts; DELETE FROM refs;');first.reload();
  expect(first.index!.snapshot()).toEqual(expected);
  expect(first.index!.similar('letter').length).toBeGreaterThan(0);first.close();
  fs.writeFileSync(path.join(dir,'.engine','index.sqlite'),'damaged test projection');
  const recovered = GraphStore.open(dir);
  try { expect(recovered.index!.snapshot()).toEqual(expected);expect(other.index!.snapshot()).toEqual(untouched); }
  finally { recovered.close();other.close(); }
});
