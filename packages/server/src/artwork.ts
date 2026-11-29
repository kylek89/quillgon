import { z } from 'zod';
import { ArtworkBrief, artworkBytes, artworkCatalog, characterPortrait, characterFields, characterProfile, editArtwork, sceneOrder, storeArtwork, validateArtSubject, worldCatalog, type Project } from '@quillgon/core';
import { Binary, HttpError, type RegisterRoute } from './routes.js';
import { adoptLegacyCovers, coverAvailability, coverPrompt, CoverOptions, generateArtworkImage } from './covers.js';
import { selectedCoverChange } from './publication.js';

export function artworkWorkspace(p: Project) {
  return {
    ...artworkCatalog(p.dir), ...coverAvailability(p),
    subjects: [
      {kind:'book' as const, id:'book', title:p.book.title},
      ...[...p.characters.values()].map(c => ({kind:'character' as const, id:c.id, title:c.bio.name})),
      ...sceneOrder(p).map(id => ({kind:'scene' as const, id, title:p.scenes.get(id)!.card.title})),
      ...worldCatalog(p.dir).entries.map(e => ({kind:'world' as const, id:e.id, title:e.title})),
    ],
  };
}

export function artworkPrompt(p: Project, b: ArtworkBrief) {
  validateArtSubject(p,b);
  if (b.kind === 'cover') return coverPrompt(p,CoverOptions.parse({direction:b.brief.slice(0,3000)}))+'\n'+b.brief;
  const s = b.subject;
  let context: unknown = p.book.title;
  if (s.kind === 'character') {
    const profile = characterProfile(p,s.id,b.scene).entering;
    const physical = Object.fromEntries(characterFields.filter(f => f.group === 'Physical' && profile[f.key]).map(f => [f.label,profile[f.key]]));
    context = {name:p.characters.get(s.id)!.bio.name,physical,at:b.scene ? p.scenes.get(b.scene)!.card.title : 'Story opening'};
  } else if (s.kind === 'scene') context = p.scenes.get(s.id)!.card;
  else if (s.kind === 'world') context = worldCatalog(p.dir).entries.find(e => e.id === s.id);
  return ['Create original '+b.kind+' artwork for '+p.book.title+'.',b.title,b.brief,'Story reference',JSON.stringify(context).slice(0,16000)].join('\n');
}

const imported = ArtworkBrief.extend({data:z.string().min(4).max(16*1024*1024).regex(/^[A-Za-z0-9+/]+={0,2}$/)});
const registry = 'canon/artwork/library.json';
export function registerArtworkRoutes(r: RegisterRoute) {
  r('GET','/api/artwork',async ({engine}) => {
    const store=engine.store;
    if(adoptLegacyCovers(store.dir))await store.commit('Register original cover artwork',{files:[registry]});
    return artworkWorkspace(store.project);
  });
  r('GET','/api/artwork/characters/:id/portrait',({engine,params,query})=>characterPortrait(engine.store.project,params.id,query.get('scene') || undefined));
  r('GET','/api/artwork/:version/image',({engine,params}) => {
    const image = artworkBytes(engine.store.dir,params.version);
    return new Binary(image.mime,image.bytes);
  });
  r('POST','/api/artwork/import',async ({engine,body}) => {
    const b = imported.parse(body), store = engine.store;
    validateArtSubject(store.project,b);
    const item = storeArtwork(store.dir,b,Buffer.from(b.data,'base64'),null);
    await store.commit('Import artwork · '+b.title,{files:[registry]});
    return item;
  });
  r('PUT','/api/artwork',async ({engine,body}) => {
    const store = engine.store;
    const files = [registry];
    const selected = editArtwork(store.dir,body,id => {const change=selectedCoverChange(store,id);files.push(change.file);return change;});
    await store.commit('Update artwork library',{files});
    return selected;
  });
  r('POST','/api/artwork/generate',({engine,body,server}) => {
    const store = engine.store, p = structuredClone(store.project), b = ArtworkBrief.parse(body);
    const prompt = artworkPrompt(p,b), available = coverAvailability(p);
    if (!available.ready) throw new HttpError(409,available.reason!);
    return server.job('artwork',async progress => {
      const {image,receipt} = await generateArtworkImage(p,prompt,progress,fetch,b.kind === 'cover' ? '1600x2560' : '1024x1024');
      const saved = storeArtwork(p.dir,b,image,receipt);
      await store.commit('Generate artwork · '+b.title,{files:[registry]});
      return saved;
    });
  });
}
