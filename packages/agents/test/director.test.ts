import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect,it } from 'vitest';
import { Engine, GraphStore, decideEdit, directBook, directorDraft, directorTurns, inspectEdit, planningChoices, readCitation, recordPlanningChoice,
  saveDirectorDraft, validateDirectorRequest, writerContext, type DirectorInput } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { OfflineSuite, ScriptedSuite } from '../src/offline.js';
const trace = () => { let count = 0; return { run: 'run-' + randomUUID(),current: () => ({ call: ++count,model: 'offline' }) }; };
const request = (mode: string,message: string,targets: unknown[] = []) => ({ id: randomUUID(),mode,message,targets });
it('sends the working page and focused question to discussion, limiting a targeted scene to page identity', async () => {
  const store = GraphStore.open(copyFixture(),{noIndex:true});
  const agents = new ScriptedSuite(), engine = new Engine(store,agents);
  const workspace = {view:'build',id:'intent',title:'Story planning · Intent',focus:'Who finds the letter?',question:'Who finds the letter?',work:'An unsaved ending',next:'Answer the next question'};
  try {
    await directBook(engine,{ ...request('discuss','What would each choice imply?'), workspace },trace());
    expect((agents.calls.at(-1)?.input as DirectorInput).workspace).toEqual(workspace);
    await directBook(engine,{ ...request('discuss','What can she know here?',[{scene:'s02'}]), workspace },trace());
    const targeted = agents.calls.at(-1)?.input as DirectorInput;
    expect(targeted.workspace).toMatchObject({view:'build',id:'intent',work:''});
    expect(JSON.stringify(targeted)).not.toContain(workspace.work);
  } finally {store.close();}
});
it('persists the composer and a sourced planning exchange, reopens an old blend and shares it only by explicit choice', async () => {
  const dir = copyFixture(), store = GraphStore.open(dir,{ noIndex: true }), engine = new Engine(store,new OfflineSuite());
  try {
    const form = directorDraft(store);
    saveDirectorDraft(store,{ basis: form.basis,draft: { ...form.draft,message: 'An unsent direction',focus: 'message',cursor: 4 } });
    const p = await directBook(engine,{ ...request('compare','Compare ways to reveal the secret.'),options: 3 },trace());
    expect(p.issues).toEqual([]); const reply = p.replies[0]; expect(reply.options).toHaveLength(3);
    expect(readCitation(store,reply.citations[0]).quote.length).toBeGreaterThan(1);
    await directBook(engine,request('discuss','What is the premise?'),trace());
    const initial = { indices: [0,2],reason: 'Let the reader hear the evasion.',scene: 's02',share: false,active: true,basis: null };
    const priorProse = store.scene('s02').prose?.body;
    await recordPlanningChoice(store,p.request.id,0,reply.options,initial);
    expect(writerContext(store.project,'s02',null).planning_choices).toBeUndefined();
    const basis = planningChoices(dir)[0].basis;
    await recordPlanningChoice(store,p.request.id,0,reply.options,{ ...initial,basis,share: true });
    const reopened = GraphStore.open(dir,{ noIndex: true });
    try {
      expect(directorDraft(reopened).draft).toMatchObject({ message: 'An unsent direction',focus: 'message',cursor: 4 });
      expect(directorTurns(dir)).toHaveLength(2);
      expect(writerContext(reopened.project,'s02',null).planning_choices?.[0]).toContain(initial.reason);
      expect(writerContext(reopened.project,'s03',null).planning_choices).toBeUndefined();
      expect(planningChoices(dir)[0].current.options).toEqual([reply.options[0],reply.options[2]]);
      expect(reopened.scene('s02').prose?.body).toBe(priorProse);
    } finally { reopened.close(); }
  } finally { store.close(); }
});
it('checks exact words at a cursor, independent locked and stale scenes, and explicit disambiguation before a call', async () => {
  const store = GraphStore.open(copyFixture(),{ noIndex: true }), agents = new ScriptedSuite(), engine = new Engine(store,agents);
  try {
    for (const id of ['s01','s02']) { store.setSceneStatus(id,{ status: 'draft',lock: 'none' }); store.saveCard({ ...store.scene(id).card,title: 'Homecoming' }); }
    expect(() => validateDirectorRequest(store,request('revise','Fix this.',[{ scene: 'Homecoming' }]))).toThrow('exact scene ID');
    expect(agents.count('direct')).toBe(0);
    store.saveProse('s01','The lamp burned low.','author');
    store.setSceneStatus('s02',{ lock: 'prose' });
    const req = request('continue','Continue in five words.',[{ scene: 'Scene 1',direction: 'Insert “Somebody waited in the doorway”',words: 5,sceneLimit: 9 },{ scene: 's02' }]);
    const turn = await directBook(engine,req,trace());
    expect(turn.issues.join(' ')).toContain('s02'); expect(agents.count('direct')).toBe(1);
    expect(store.scene('s01').prose!.body).toBe('The lamp burned low.');
    const proposal = inspectEdit(store,turn.proposal!); expect(proposal.groups).toHaveLength(1);
    const group = proposal.groups[0]; expect(group.changes[0].audit).toMatchObject({ requestedWords: 5,resultWords: 9 });
    await decideEdit(store,proposal.id,group.id,{ state: 'accepted',reason: 'Keep the doorway.' });
    expect(store.scene('s01').prose?.body).toBe('The lamp burned low. Somebody waited in the doorway');
    const over = await directBook(engine,request('continue','Add words.',[{ scene: 's01',words: 5,sceneLimit: 9 }]),trace());
    expect(over.proposal).toBeNull(); expect(over.issues.join(' ')).toContain('scene limit');
    expect(await directBook(engine,req,trace())).toEqual(turn);
  } finally { store.close(); }
});
it('revises a 7,504-word scene in eight bounded calls and opens the original span after a later edit', async () => {
  const store = GraphStore.open(copyFixture(),{ noIndex: true });
  const agents = new ScriptedSuite({ direct: async i => ({ answer: 'Reviewed the bell.',replacement: i.target!.passage.replace('bell','chime'),
    narration: { pov: i.target!.pov,tense: i.target!.tense,cast: i.target!.cast },evidence: [{ slot: 1,quote: 'bell' }],options: [] }) });
  try {
    store.setSceneStatus('s01',{ status: 'draft',lock: 'none' });
    const original = Array.from({ length: 7504 },() => 'bell').join(' '); store.saveProse('s01',original,'author');
    const turn = await directBook(new Engine(store,agents),request('revise','Change the opening bell in each part.',[{ scene: 's01' }]),trace());
    expect(turn.issues).toEqual([]); expect(agents.count('direct')).toBe(8);
    const calls = agents.calls.map(c => c.input as DirectorInput);
    expect(calls.every(c => c.target!.passage.trim().split(/\s+/).length <= 1000)).toBe(true);
    const p = inspectEdit(store,turn.proposal!); expect(p.groups[0].changes).toHaveLength(8);
    const anchor = p.groups[0].changes[6].audit!.sources[0];
    expect(anchor.start).toBeGreaterThan(25000); expect(readCitation(store,anchor).quote.trim().split(' ')).toHaveLength(1000);
    fs.writeFileSync(path.join(store.dir,'scenes/s01/prose.md'),'A later hand edit.');
    await expect(decideEdit(store,p.id,p.groups[0].id,{ state: 'accepted',reason: '' })).rejects.toThrow('source changed');
    expect(readCitation(store,anchor).quote).toContain('bell');
  } finally { store.close(); }
},60_000);
