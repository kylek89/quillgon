import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Discovery } from './discovery-fields.js';
import { PassageCitation } from './source-fields.js';
import { readCitation } from './citations.js';
import { approvedEdition, readApprovedRevision } from './edition.js';
import { currentFile, applyFileTransaction, type FileChange } from './file-transaction.js';
import { paths, serialise } from './project.js';
import { CharacterBio, CharacterVoice, StoryClaim } from './schemas/index.js';
import type { GraphStore } from './store.js';
import { slugify, toYaml } from './util.js';
import { proposedCollection } from './world.js';

type Proposed = Discovery & { citation: PassageCitation };
const vote = z.object({ state: z.enum(['accepted','rejected']),reason: z.string().max(2000).default('') });
const receipt = vote.extend({ at: z.iso.datetime(),entity: z.string().nullable(),source: PassageCitation });
const fileFor = (turn: string,index: number) => 'canon/discoveries/' + z.uuid().parse(turn) + '/' + z.number().int().nonnegative().parse(index) + '.json';
export function discoveryDecision(store: GraphStore,turn: string,index: number) {
  const body = currentFile(store.dir,fileFor(turn,index)); return body ? receipt.parse(JSON.parse(body)) : null;
}
export async function decideDiscovery(store: GraphStore,turn: string,index: number,entry: Proposed,raw: unknown) {
  const choice = vote.parse(raw), file = fileFor(turn,index);
  const prev = discoveryDecision(store,turn,index);
  if (prev) { if (prev.state !== choice.state) throw new Error('This suggestion already has a decision.'); return prev; }
  store.reload();
  const p = store.project, source = readCitation(store,entry.citation), files: FileChange[] = [];
  let entity: string | null = null;
  function write(file: string,after: string) { files.push({ file,before: currentFile(store.dir,file),after }); }
  if (choice.state === 'accepted') {
    if (source.quote !== entry.quote) throw new Error('The stored words no longer match this suggestion.');
    const id = slugify(entry.title);
    if (!id) throw new Error('Give this suggestion a usable name.');
    entity = id;
    switch (entry.kind) {
      case 'collection':
        files.push(proposedCollection(store.dir,entry.title,entry.description)); break;
      case 'character':
        if ([...p.characters.values()].some(c => c.id === id || [c.bio.name,...c.bio.aliases].some(n => n.toLowerCase() === entry.title.toLowerCase())) ||
          [paths.bio(id),paths.voice(id),paths.state(id)].some(f => currentFile(store.dir,f) !== null)) throw new Error('A character already uses that name or identity.');
        write(paths.bio(id),serialise.bio(CharacterBio.parse({ id,name: entry.title,background: entry.description })));
        write(paths.voice(id),serialise.voice(CharacterVoice.parse({})));
        write(paths.state(id),toYaml({}));
        break;
      case 'rule':
        if (p.style.sheet.guidance.includes(entry.description)) throw new Error('The book already uses this writing rule.');
        write(paths.styleSheet,toYaml({ ...p.style.sheet,guidance: [...p.style.sheet.guidance,entry.description] })); break;
      case 'place':
        if (p.locations.locations.some(v => v.id === id)) throw new Error('A place already uses that identity.');
        write(paths.locations,toYaml({ locations: [...p.locations.locations,{ id,name: entry.title,description: entry.description,near: [] }] })); break;
      case 'fact':
        if (p.factGlossary.facts.some(f => f.id === id)) throw new Error('A fact already uses that identity.');
        write(paths.factGlossary,toYaml({ facts: [...p.factGlossary.facts,{ id,statement: entry.description }] })); break;
      case 'relationship': {
        const scene = entry.citation.key, revision = approvedEdition(store.dir).accepted[scene]?.revision;
        if (!revision || !['scene','approved'].includes(entry.citation.kind)) throw new Error('Approve the scene supporting this relationship before adding it to story evidence.');
        if (!entry.from || !entry.to || entry.from === entry.to || !p.characters.has(entry.from) || !p.characters.has(entry.to)) throw new Error('A relationship needs two different existing characters.');
        const passage = readApprovedRevision(store.dir,revision).passage;
        if (passage.slice(entry.citation.start,entry.citation.end) !== entry.quote) throw new Error('The approved passage differs from the cited evidence.');
        entity = randomUUID();
        const claim = StoryClaim.parse({ id: entity,kind: 'relationship',subject: entry.from,predicate: entry.title,value: entry.description,
          holder: entry.from,target: entry.to,certainty: 'believed',effective: scene,disclosed: scene,supersedes: null,
          evidence: { scene,revision,start: entry.citation.start,end: entry.citation.end,quote: entry.quote } });
        write(paths.claims,toYaml({ claims: [...p.claims ?? [],claim] })); break;
      }
    }
  }
  const decision = receipt.parse({ ...choice,at: new Date().toISOString(),source: entry.citation,entity });
  files.push({ file,before: null,after: JSON.stringify(decision,null,2) + '\n' });
  applyFileTransaction(store.dir,files);
  const commit = store.repo.commitReviewed((choice.state === 'accepted' ? 'Adopt ' : 'Decline ') + entry.kind + ' · ' + entry.title,files);
  store.reload(); await commit; return decision;
}
