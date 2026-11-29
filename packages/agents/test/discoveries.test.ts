import { randomUUID } from 'node:crypto';
import { expect,it,vi } from 'vitest';
import { GraphStore,Engine, decideDiscovery,directBook,discoveryDecision,readCitation,requestedDiscoveries,writerContext } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { OfflineSuite } from '../src/offline.js';

it('proposes exactly two new dossiers and one rule, saves their independent decisions and keeps the assessed words',async () => {
  const store = GraphStore.open(copyFixture(),{ noIndex: true }), agents = new OfflineSuite(), engine = new Engine(store,agents);
  const t = { run: 'discovery-fixture',current: () => ({ call: 1,model: 'offline' }) };
  try {
    store.saveProse('s01','Helen Weaver spoke. Robin Finch looked up.','author');
    const request = { id: randomUUID(),mode: 'discover',message: 'Suggest two new dossiers and one rule.',targets: [{ scene: 's01' }] };
    const result = await directBook(engine,request,t);
    expect(result.issues).toEqual([]);
    const [helen,robin,rule] = result.discoveries!;
    expect([helen.title,robin.title,rule.kind]).toEqual(['Helen Weaver','Robin Finch','rule']);
    expect(store.project.characters.has('helen-weaver')).toBe(false);
    expect(store.project.style.sheet.guidance).not.toContain(rule.description);
    await decideDiscovery(store,request.id,0,helen,{ state: 'accepted',reason: 'Introduce Helen here.' });
    await decideDiscovery(store,request.id,1,robin,{ state: 'rejected' });
    await decideDiscovery(store,request.id,2,rule,{ state: 'accepted' });
    expect(store.project.characters.get('helen-weaver')?.bio.name).toBe('Helen Weaver');
    expect(store.project.characters.has('robin-finch')).toBe(false);
    expect(writerContext(store.project,'s01',null).style_rules).toContain(rule.description);
    store.saveProse('s01','A different opening.','author');
    const reloaded = GraphStore.open(store.dir,{ noIndex: true });
    try { expect(discoveryDecision(reloaded,request.id,0)?.reason).toBe('Introduce Helen here.'); expect(readCitation(reloaded,helen.citation).quote).toBe(helen.quote); }
    finally { reloaded.close(); }
    vi.spyOn(agents,'direct').mockResolvedValueOnce({ answer: 'Missing a dossier.',evidence: [],options: [],narration: null,replacement: null,discoveries: [] });
    const wrong = await directBook(engine,{ ...request,id: randomUUID() },t);
    expect(wrong.discoveries).toBeUndefined(); expect(wrong.issues).toHaveLength(1);
    expect(() => requestedDiscoveries('Give me 90 dossiers')).toThrow();
  } finally { store.close(); }
});
