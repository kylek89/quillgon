import { expect, it, vi } from 'vitest';
import {
  applyExtraction, approvedEdition, assignContext, chapterForecast, characterProfile, configureEncounters, designateEncounter, cardHash,
  encounterCoverage, extractInput, runExtraction, saveCharacterProfile, saveContext, writerContext,
} from '@quillgon/core';
import { writer } from '../src/agents/writer/index.js';
import { reviseProse } from '../src/agents/reviser/index.js';
import { extractor } from '../src/agents/extractor/index.js';
import { fixtureEngine } from './helpers.js';

it('uses the same opening state and author limits for a flashback in all three writing paths', async () => {
  const { store, engine, agents } = await fixtureEngine();
  try {
    store.saveStructure({acts:[{id:'act',chapters:[{id:'ch',scenes:['s01','s02','s03']}]}]});
    for (const [id,day] of [['s01','2'],['s02','10'],['s03','4']]) {
      store.saveCard({...store.scene(id).card, pov:'mara', characters:['mara'], story_time:{start:'Day ' + day}});
    }
    const snap = {knows:['early-news'],wants:'',location:null,feels:{},alive:true};
    store.saveCharacterState('mara',{s01:snap,s02:{...snap,knows:['future-news']}});
    await configureEncounters(engine,{enabled:true, boundaries:'Cut at the garden gate.',explicitness:'Fade to black'});
    store.saveCard({...store.scene('s03').card,encounter:{purpose:'A change in trust',goals:[],reason:'A turning point'},
      reveals:['unheard-secret'],deltas:[{character:'mara',learns:['unheard-secret'],forgets:[],dies:true}]});
    const draft = writerContext(store.project,'s03',null), seen = vi.spyOn(agents,'reviseProse');
    await engine.pipeline.regenerate('s03','minimal');
    const revised = seen.mock.calls[0][0];
    const read = extractInput(store,'s03');
    for (const prompt of [writer.render(draft),reviseProse.render(revised),extractor.render(read)]) {
      expect(prompt).toContain('Cut at the garden gate.');
      expect(prompt).toContain('early-news');
      expect(prompt).not.toContain('future-news');
    }
    expect(revised.states).toEqual(draft.states);
    expect(read.states_before[0].snapshot).toEqual(draft.states[0].snapshot);
    const result = await runExtraction(store,agents,'s03','Mara folded her gloves.');
    applyExtraction(store,result);
    expect(store.project.characters.get('mara')?.state.s03).toMatchObject({knows:['early-news'],alive:true});
    expect(result.contradictions.some(c => c.field === 'reveals')).toBe(true);
    const policy = {scene:'s03',perspective:'pov',edition:'approved',sources:['approved'],budget:40};
    const receipt = await saveContext(store,{policy,query:'a garden gate'});
    await assignContext(store,receipt.id,{use:true,previous:null});
    await engine.pipeline.regenerate('s03','minimal');
    const scoped = seen.mock.calls.at(-1)![0];
    expect(scoped.states).toEqual([]);
    expect(scoped.voices).toEqual([]);
    expect(scoped.context_sources).toBeDefined();
    expect(extractInput(store,'s03').states_before).toEqual([]);
    expect(scoped.encounter_settings?.boundaries).toBe('Cut at the garden gate.');
    const update = (rhythm:string) => saveCharacterProfile(store,'mara',undefined,{
      basis:characterProfile(store.project,'mara').basis,traits:{rhythm},
    });
    await update('Long, measured pauses.');
    expect(store.sceneProfileReview('s03')).toBeNull();
    const live = await saveContext(store,{policy:{...policy,edition:'working',sources:['character']},query:'Mara'});
    await assignContext(store,live.id,{use:true,previous:receipt.id});
    await update('Short, clipped responses.');
    expect(store.sceneProfileReview('s03')?.characters.map(c => c.id)).toEqual(['mara']);
  } finally { store.close(); }
});

it('tracks the onset, active range, reversal and acknowledgement of a character edit across reloads', async () => {
  const {store} = await fixtureEngine();
  try {
    const ids = ['s01','s02','s03','s04','s05'];
    store.saveStructure({acts:[{id:'act',chapters:[{id:'ch',scenes:ids}]}]});
    ids.forEach((id,i) => store.saveCard({...store.scene(id).card,pov:id === 's03' ? 'tom' : 'mara',
      characters:[id === 's03' ? 'tom' : 'mara'],story_time:{start:'Day ' + (i+1)}}));
    store.setSceneStatus('s02',{status:'approved'});
    const approved = approvedEdition(store.dir).accepted.s02.revision;
    const set = (traits: {rhythm?:string}) => saveCharacterProfile(store,'mara','s02',{
      basis:characterProfile(store.project,'mara','s02').basis, traits,until:{rhythm:'s05'},
    });
    await set({rhythm:'Leaves a pause before every answer.'});
    store.reload();
    const pending = () => ids.filter(id => store.sceneProfileReview(id));
    expect(pending()).toEqual(['s02','s04']);
    const first = store.sceneProfileReview('s02')!;
    await set({rhythm:'Answers abruptly.'});
    await expect(store.acknowledgeProfileReview('s02',first.basis)).rejects.toThrow('changed');
    await store.acknowledgeProfileReview('s02',store.sceneProfileReview('s02')!.basis);
    store.reload();
    expect(pending()).toEqual(['s04']);
    await set({});
    expect(pending()).toEqual(['s02']);
    expect(approvedEdition(store.dir).accepted.s02.revision).toBe(approved);
  } finally { store.close(); }
});

it('carries an editable chapter cadence through card selection without creating confirmed encounters or knowledge', async () => {
  const {engine,store,agents} = await fixtureEngine();
  try {
    const proposals = vi.spyOn(agents,'structures');
    await configureEncounters(engine,{enabled:true});
    const pl = engine.pipeline, alternatives = await pl.proposeStructures();
    expect(proposals.mock.calls[0][0].encounter_settings?.interval).toBe(2);
    const [first,second] = alternatives.alternatives[0].acts.flatMap(a => a.chapters);
    await pl.pickStructure(0,{[first.id]:'tension'});
    expect(pl.cardsInput(first.id).intimacy?.forecast).toBe('tension');
    expect(pl.cardsInput(second.id).intimacy?.forecast).toBe('sex');
    const alt = (await pl.proposeCards(second.id)).alternatives[0];
    expect(alt.cards.some(c => c.id === alt.forecast_scene)).toBe(true);
    const ids = await pl.pickCards(second.id,0);
    await pl.setChapterForecast(second.id,'sex',ids[0]);
    store.reload();
    expect(encounterCoverage(store.project).forecasts).toContainEqual({chapter:second.id,kind:'sex',scene:ids[0]});
    for (const id of ids) {
      expect(store.scene(id).card.encounter).toBeUndefined();
      for (const c of store.project.characters.values()) expect(c.state[id]).toBeUndefined();
    }
    await designateEncounter(engine,ids[0],{base:cardHash(store.scene(ids[0]).card),plan:{kind:'tension',purpose:'They almost speak.',goals:[],reason:''}});
    store.saveProse(ids[0],'They paused in the garden.','author');
    store.setSceneStatus(ids[0],{status:'approved'});
    const coverage = encounterCoverage(store.project);
    expect(coverage.windows.flatMap(w => w.scenes)).not.toContain(ids[0]);
    expect(coverage.approvedWindows.flatMap(w => w.scenes)).not.toContain(ids[0]);
    await pl.setChapterForecast(second.id,'none');
    expect(encounterCoverage(store.project).forecasts.some(f => f.chapter === second.id)).toBe(false);
    expect(chapterForecast(undefined,2,'sex')).toBe('none');
  } finally { store.close(); }
});
