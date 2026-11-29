import {expect,it} from 'vitest';
import {runEditorial,inspectEditorial,findingAction,editorialCatalog,readCitation,decideEdit,inspectEdit,writerContext} from '@quillgon/core';
import {fixtureEngine} from './helpers.js';

it('freezes repeated chapter identities and findings, reruns the same chapter and links its exact correction',async()=>{
  const {store,engine}=await fixtureEngine();
  try {
    const structure=structuredClone(store.project.structure),chapters=structure.acts.flatMap(a=>a.chapters);
    chapters[0].title='Homecoming';chapters[1].title='Homecoming';store.saveStructure(structure);
    const chapter=chapters[1],id=chapter.scenes[0],body='She walked home before the bell.';
    store.saveProse(id,body,'author');store.setSceneStatus(id,{status:'approved'});
    const scope={kind:'chapter',id:chapter.id,edition:'approved'},reader=await runEditorial(engine,{category:'reader',scope});
    const a=inspectEditorial(store,reader.id);expect(a.sources.map(s=>s.scene)).toEqual([id]);expect(a.label).toMatch(/Homecoming/);
    const other=await runEditorial(engine,{category:'narration',scope});const r=inspectEditorial(store,other.id),f=r.findings[0];
    const next=await findingAction(store,r.id,f.id,{state:'propose',basis:r.basis,note:'Use her usual pace.',original:'walked',replacement:'hurried'});
    const p=inspectEdit(store,next.proposal!);await decideEdit(store,p.id,p.groups[0].id,{state:'accepted',reason:'Her usual pace.'});
    expect(inspectEditorial(store,r.id).proposals[0].states).toEqual(['accepted']);
    await findingAction(store,r.id,f.id,{state:'resolved',basis:r.basis,note:'Reviewed the correction.'});
    expect(inspectEditorial(store,r.id).log[0].state).toBe('resolved');expect(readCitation(store,f.source.citation).quote).toBe(body);
    const rename=structuredClone(store.project.structure);rename.acts.flatMap(a=>a.chapters).find(c=>c.id===chapter.id)!.title='Return';
    store.saveStructure(rename);store.setSceneStatus(id,{status:'approved'});
    const newer=await runEditorial(engine,{category:'reader',scope});expect(inspectEditorial(store,newer.id).label).toMatch(/Return/);
    expect(inspectEditorial(store,reader.id).label).toMatch(/Homecoming/);expect(newer.id).not.toBe(reader.id);
  } finally {store.close();}
});
it('changing a book to present tense lists only affected written scenes and preserves an approved past-tense copy',async()=>{
  const {store}=await fixtureEngine();
  try {
    store.saveCard({...store.scene('s02').card,narration:{tense:'present'}});
    store.setSceneStatus('s01',{status:'approved'});store.updateBook({tense:'present'});
    const impact=inspectEditorial(store,editorialCatalog(store.dir).find(r=>r.category==='narration')!.id);
    expect(impact.sources.map(s=>s.scene)).toContain('s01');expect(impact.sources.map(s=>s.scene)).not.toContain('s02');
    store.saveCard({...store.scene('s01').card,narration:{tense:'past',pov_mode:'first'}});
    expect(writerContext(store.project,'s01',null).book).toMatchObject({tense:'past',pov_mode:'first'});
  } finally {store.close();}
});
