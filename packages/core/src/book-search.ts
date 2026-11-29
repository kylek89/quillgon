import { editorialCatalog,editorialText } from './editorial.js';
import { z } from 'zod';
import { pinCurrentSource,currentSource, type SourceText } from './citations.js';
import { approvedEdition,readApprovedRevision } from './edition.js';
import { searchAttachments } from './attachments.js';
import { worldCatalog } from './world.js';
import type { PassageCitation } from './source-fields.js';
import type { GraphStore } from './store.js';

export const SearchGroup = z.enum(['all','scene','chapter','character','material','report','history','setting','command','series','story']);
type Group = z.infer<typeof SearchGroup>;
type Destination = { view: string;id?: string };
export interface BookSearchHit { key: string;group: Group;title: string;detail: string;excerpt: string;route?: Destination;citation?: PassageCitation }
type Candidate = BookSearchHit & { rank: number;capture?: () => PassageCitation };
export async function findInBook(store: GraphStore, input: string, group: Group = 'all',series: { id: string;title: string }[] = []) {
  const query = input.trim().slice(0,300);
  if (!query) return [];
  SearchGroup.parse(group);
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'), pattern = new RegExp(escaped,'iu');
  const p = store.project,result: Candidate[] = [];
  const placed = store.places();
  function add(kind: Group,key: string,title: string,detail: string,body: string,route?: Destination,source?: { kind: SourceText['kind'];key: string },provided?: PassageCitation) {
    if (group !== 'all' && group !== kind) return;
    const name = pattern.exec(title), meta = pattern.exec(detail + ' ' + key), hit = pattern.exec(body);
    if (!name && !meta && !hit) return;
    const start = hit?.index ?? 0,end = hit ? start + hit[0].length : Math.min(150,body.length);
    const rank = title.toLowerCase() === query.toLowerCase() || key === query ? 0 : name || meta ? 1 : 2;
    result.push({ key: kind + '/' + key,group: kind,title,detail,excerpt: body.slice(Math.max(0,start-50),end+75),route,rank,citation: provided,
      ...(source ? { capture: () => pinCurrentSource(store,source.kind,source.key,start,end) } : {}) });
  }
  let chapterNumber = 0,sceneNumber = 0;
  const edition = approvedEdition(store.dir);
  for (const a of p.structure.acts) for (const ch of a.chapters) {
    const detail = 'Chapter ' + ++chapterNumber + ' · ' + a.title + ' · ' + ch.id;
    add('chapter',ch.id,ch.title,detail,ch.summary,{ view: 'outline',id: ch.id });
    for (const id of ch.scenes) {
      const s = p.scenes.get(id);if (!s) continue;
      const label = 'Scene ' + ++sceneNumber + ' · ' + id + ' · ' + detail;
      const body = s.prose?.body.replace(/\r\n/g,'\n') ?? '';
      add('scene',id,s.card.title,label,body,{ view: 'scene',id },body ? { kind: 'scene',key: id } : undefined);
      const ref = edition.accepted[id];
      if (ref) { const frozen = readApprovedRevision(store.dir,ref.revision);
        if (frozen.passage !== body || frozen.card.title !== s.card.title) add('scene','approved-'+id,frozen.card.title,'Approved · '+label,frozen.passage,undefined,{ kind:'approved',key:id }); }
    }
  }
  for (const [id,s] of p.scenes) if (!placed.has(id)) add('scene',id,s.card.title,'Unplaced · ' + id,s.prose?.body ?? '',{ view: 'scene',id },s.prose ? { kind: 'scene',key: id } : undefined);
  for (const c of p.characters.values()) { const s = currentSource(store,'character',c.id)!;
    add('character',c.id,c.bio.name,[c.id,...c.bio.aliases].join(' · '),s.passage,{ view: 'characters',id: c.id },s); }
  for (const e of worldCatalog(store.dir).entries) { const s = currentSource(store,'world',e.id)!;
    add('material',e.id,e.title,[e.type,...e.aliases].join(' · '),s.passage,{ view: 'world',id: e.id },s); }
  for (const a of searchAttachments(store,query)) add('material',a.citation.key,a.title,'Source file',a.excerpt,undefined,undefined,a.citation);
  for (const name of store.listReports().filter(f => /^[\w.-]+\.(?:md|txt|json|yaml)$/.test(f))) {
    const source = currentSource(store,'report',name);if (source) add('report',name,name,'Editorial report',source.passage,undefined,source);
  }
  for(const r of editorialCatalog(store.dir)) {
    const s=editorialText(store.dir,r.id);add('report',r.id,s.title,'Saved editorial report',s.passage,{view:'reader',id:r.id},{kind:'report',key:r.id});
  }
  const facts = [...p.factGlossary.facts.map(f => ({ kind: 'fact' as const,key: f.id })),...(p.claims ?? []).map(f => ({ kind: 'fact' as const,key: f.id })),
    ...p.timeline.events.map(e => ({ kind: 'event' as const,key: e.id }))];
  for (const f of facts) { const s = currentSource(store,f.kind,f.key);if (s) add('story',s.key,s.title,s.kind,s.passage,undefined,s); }
  if (group === 'all' || group === 'history') for (const c of await store.repo.log(500)) add('history',c.hash,c.message,c.date,c.body,{ view: 'history',id: c.hash });
  for (const t of series) add('series',t.id,t.title,'Series · ' + t.id,'',{ view: 'library',id: t.id });
  for (const [id,title] of [['models','Models and cost'],['voice','Voice and dictation'],['style','House style'],['prompts','Agent prompts'],['appearance','Appearance'],['book','Book settings']])
    add('setting',id,title,'Settings','',{ view: 'settings',id });
  for (const [view,title] of [['director','Ask the Director'],['edits','Review proposed edits'],['evidence','Review facts and beliefs'],['reading','Publish approved edition'],['world','Manage book materials'],['library','Manage library'],['reader','Run reader report']])
    add('command',view,title,'Command','',{ view });
  return result.sort((a,b) => a.rank-b.rank || a.title.localeCompare(b.title) || a.key.localeCompare(b.key)).slice(0,80).map(({ rank: _rank,capture,...v }) => ({
    ...v,citation: v.citation ?? capture?.(),
  }));
}
