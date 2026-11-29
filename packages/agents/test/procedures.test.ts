import {expect,it} from 'vitest';
import {procedures,editProcedure,useProcedures,recordEdit,savedSource} from '@quillgon/core';
import {fixtureEngine} from './helpers.js';

it('requires evidence and review for learned instructions, tracks use and restores an earlier scoped version',async()=>{
  const {store}=await fixtureEngine();try {
    for(const id of ['s01','s02','s03'])recordEdit(store,id,'Her gaze lingered.','Her look lingered.');
    const save=(c:object)=>editProcedure(store,{...c,basis:procedures(store).basis});
    const suggestion=procedures(store).suggestions.find(s=>s.id.includes('gaze'))!;
    let d=await save({action:'infer',suggestion:suggestion.id,task:'revision',reviewBy:null});
    const first=d.rules[0];expect(useProcedures(store,'revision')).toEqual([]);expect(savedSource(store.dir,first.source).passage).toContain('s02');
    await save({action:'accept',id:first.id,reason:'This is how Mara describes looking.'});
    expect(useProcedures(store,'draft')).toEqual([]);expect(useProcedures(store,'revision')[0].id).toBe(first.id);
    expect(procedures(store).rules[0].lastUsed).toBeTruthy();
    d=await save({action:'revise',id:first.id,topic:first.topic,instruction:'Mara notices hands before faces.',task:'draft',reviewBy:'2099-01-01',reason:'After she loses her sight in one eye.'});
    const next=d.rules.at(-1)!;await expect(save({action:'accept',id:next.id,reason:'New approach.'})).rejects.toThrow(/replace/);
    await save({action:'accept',id:next.id,replace:[first.id],reason:'Use this for new scenes.'});
    expect(useProcedures(store,'draft','2100-01-01T00:00:00.000Z')).toEqual([]);
    expect(procedures(store,'2100-01-01T00:00:00.000Z').rules.at(-1)?.stale).toBe(true);
    await save({action:'retract',id:next.id,reason:'Different viewpoint.'});await save({action:'restore',id:first.id,reason:'Restore the revision instruction.'});
    expect(useProcedures(store,'revision')[0].id).toBe(first.id);expect(useProcedures(store,'draft')).toEqual([]);
  } finally{store.close();}
});
