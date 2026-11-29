import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {unzipSync} from 'fflate';
import {expect,it,vi} from 'vitest';
import {artworkBytes,artworkCatalog,characterPortrait,BookLibrary,createArchive,editArtwork,GraphStore,restoreArchive,storeArtwork,type ArtworkBrief} from '@quillgon/core';
import {copyFixture} from '../../core/test/helpers.js';
import {artworkPrompt} from '../src/artwork.js';
import {adoptLegacyCovers,generateArtworkImage} from '../src/covers.js';
import {exportApproved,publicationForm,savePublicationSettings,selectedCoverChange} from '../src/publication.js';

const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGo0AAAAASUVORK5CYII=','base64');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'quillgon-art-'));
it('pins the selected cover, records the scene-specific portrait brief and restores original image bytes independently of Git',async()=>{
  const store=GraphStore.open(copyFixture(),{noIndex:true}),source=new BookLibrary(temp()),full=new BookLibrary(temp()),small=new BookLibrary(temp());
  const book=source.register(store),p=store.project;
  try {
    await store.repo.init();store.setSceneStatus('s01',{status:'approved'});
    const cover:ArtworkBrief={title:'The harbour',kind:'cover',subject:{kind:'book',id:'book'},brief:'A silver key above black water.'};
    const first=storeArtwork(p.dir,cover,image,null);
    const choose=(id:string,version:string)=>editArtwork(p.dir,{id,version,action:'select',basis:artworkCatalog(p.dir).basis},v=>selectedCoverChange(store,v));
    choose(first.id,first.version);
    const publication=await exportApproved(store,'epub');
    expect(Buffer.from(unzipSync(publication.bytes)['EPUB/cover.png'])).toEqual(image);
    const portrait:ArtworkBrief={title:'Mara at the quay',kind:'portrait',subject:{kind:'character',id:'mara'},scene:'s03',brief:'Charcoal, side light.'};
    p.characters.get('mara')!.bio.profile={hair:'Black braid'};
    const prompt=artworkPrompt(p,portrait);expect(prompt).toContain('Black braid');expect(prompt).toContain(p.scenes.get('s03')!.card.title);
    vi.stubEnv('QUILLGON_OFFLINE','0');vi.stubEnv('IMAGE_TEST_KEY','disposable');
    p.book.models.frontier={provider:'openai',model:'example',api_key_env:'IMAGE_TEST_KEY',base_url:'https://example.invalid/v1'};
    const provider=vi.fn().mockResolvedValue(Response.json({data:[{b64_json:image.toString('base64')}],usage:{input_tokens:52},cost_usd:0.12},{headers:{'x-request-id':'portrait-test'}}));
    const result=await generateArtworkImage(p,prompt,()=>{},provider);
    expect(result.receipt).toMatchObject({costUsd:0.12,usage:{input_tokens:52},requestId:'portrait-test',route:'https://example.invalid/v1'});
    const face=storeArtwork(p.dir,portrait,result.image,result.receipt);choose(face.id,face.version);
    expect(characterPortrait(p,'mara','s02')).toBeNull();expect(characterPortrait(p,'mara','s03')?.id).toBe(face.version);
    const newer=storeArtwork(p.dir,{...cover,asset:first.id,brief:'Later cover version'},image,null);
    const form=publicationForm(store);
    await savePublicationSettings(store,{basis:form.basis,metadata:{...form.metadata,cover:newer.version}});
    expect(artworkCatalog(p.dir).selections['cover/book/book']).toBe(newer.version);
    choose(first.id,first.version);
    const catalog=artworkCatalog(p.dir);expect(catalog.selections['cover/book/book']).toBe(first.version);expect(newer.version).not.toBe(first.version);
    editArtwork(p.dir,{id:first.id,action:'archive',archived:true,basis:catalog.basis});
    expect((await exportApproved(store,'epub')).bytes).toEqual(publication.bytes);
    await store.checkpoint('Art and manuscript');
    const tracked=execFileSync('git',['ls-files'],{cwd:p.dir,encoding:'utf8'});
    expect(tracked).toContain('canon/artwork/library.json');expect(tracked).not.toContain('assets/objects/');
    const big=createArchive(source,{book},'Full collection'),light=createArchive(source,{book},'Briefs only',false,false);
    expect(Object.keys(big.manifest.books[0].files).filter(f=>f.startsWith('assets/objects/'))).toHaveLength(1);
    expect(Object.keys(light.manifest.books[0].files).some(f=>f.startsWith('assets/objects/'))).toBe(false);
    await restoreArchive(full,big.bytes);await restoreArchive(small,light.bytes);
    const restored=GraphStore.open(full.book(book).dir,{noIndex:true});
    try {expect((await exportApproved(restored,'epub')).bytes).toEqual(publication.bytes);expect(artworkBytes(restored.dir,face.version).bytes).toEqual(image);}finally{restored.close();}
    const thin=artworkCatalog(small.book(book).dir);expect(thin.assets.find(a=>a.id===face.id)?.versions[0]).toMatchObject({available:false,scene:'s03',receipt:{costUsd:0.12}});
    expect(()=>artworkBytes(small.book(book).dir,face.version)).toThrow('Restore an archive with artwork');
    const again=new BookLibrary(temp());
    try {await restoreArchive(again,createArchive(small,{book},'Next backup').bytes);expect(artworkCatalog(again.book(book).dir).assets[0].versions[0].available).toBe(false);}finally{again.close();}
  } finally {vi.unstubAllEnvs();store.close();source.close();full.close();small.close();}
},60000);

it('keeps older cover links, creation dates and briefs when adopting an existing book',()=>{
  const store=GraphStore.open(copyFixture(),{noIndex:true}),id='12345678-1234-4234-8234-123456789abc';
  const folder=path.join(store.dir,'covers'),at='2025-02-20T12:30:00.000Z';
  try {
    fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,id+'.png'),image);
    fs.writeFileSync(path.join(folder,id+'.json'),JSON.stringify({id,title:'Original jacket',created:at,model:'original-model',options:{direction:'Cold harbour'},prompt:'Original jacket brief'}));
    expect(adoptLegacyCovers(store.dir)).toBe(1);expect(adoptLegacyCovers(store.dir)).toBe(0);
    expect(artworkCatalog(store.dir).assets[0].versions[0]).toMatchObject({id,at,brief:'Cold harbour',receipt:{model:'original-model',costUsd:null}});
    expect(artworkBytes(store.dir,id).bytes).toEqual(image);
  } finally {store.close();}
});
