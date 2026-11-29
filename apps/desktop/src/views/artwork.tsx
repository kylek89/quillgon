import { useEffect, useState } from 'react';
import type { ArtworkBrief, artworkCatalog } from '@quillgon/core';
import { Button, Field } from '../components/ui';
import { artworkImageUrl, downloadBookFile, get, post, put } from '../lib/api';
import { useApp } from '../lib/app';

type Subject = ArtworkBrief['subject'] & {title:string};
type Library = ReturnType<typeof artworkCatalog> & {subjects:Subject[];ready:boolean;reason?:string};
type Saved = {id:string;version:string};

async function imageData(file: File) {
  if (file.size > 12*1024*1024) throw new Error('Choose an image up to 12 MB.');
  return new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.readAsDataURL(file);
  });
}
export function Artwork({initial}:{initial?:string}) {
  const {job,project} = useApp();
  const [library,setLibrary] = useState<Library|null>(null);
  const [id,setId] = useState(initial ?? ''), [revision,setRevision] = useState('');
  const [kind,setKind] = useState<ArtworkBrief['kind']>('portrait'), [entity,setEntity] = useState('');
  const [title,setTitle] = useState(''), [brief,setBrief] = useState(''), [scene,setScene] = useState('');
  const [file,setFile] = useState<File|null>(null), [renamed,setRenamed] = useState('');
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('');
  useEffect(() => {
    let current = true;
    get<Library>('/artwork').then(v=>{if(current)setLibrary(v);},e=>{if(current)setError(e.message);});
    return () => {current=false;};
  },[project?.dir]);
  const asset = library?.assets.find(a=>a.id===id), purpose = asset?.kind ?? kind;
  const choices = library?.subjects.filter(s=>purpose==='reference' || s.kind===(purpose==='cover'?'book':'character')) ?? [];
  const subject = asset?.subject ?? choices.find(s=>s.kind+'/'+s.id===entity) ?? choices[0];
  const version = asset?.versions.find(v=>v.id===revision) ?? asset?.versions.at(-1);
  const selectionKey=asset && [asset.kind,asset.subject.kind,asset.subject.id].join('/')+(asset.kind==='portrait' ? '@'+(version?.scene ?? 'opening') : '');
  const selected=selectionKey && library?.selections[selectionKey];
  const effectiveTitle = asset?.title ?? title.trim();
  const canSave = !!subject && !!effectiveTitle && !!brief.trim() && !asset?.archived;
  async function work(action:()=>Promise<string>) {
    setBusy(true);setError('');setNotice('');
    try { const message=await action();setLibrary(await get('/artwork'));setNotice(message); }
    catch(e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }
  async function save(generate:boolean) {
    if(!subject)throw new Error('Choose a subject.');
    const b:ArtworkBrief = {asset:asset?.id,kind:purpose,title:effectiveTitle,brief,subject:{kind:subject.kind,id:subject.id},scene:scene || undefined};
    const saved = generate ? await job<Saved>('/artwork/generate',b,'Generate artwork')
      : await post<Saved>('/artwork/import',{...b,data:await imageData(file!)});
    setId(saved.id);setRevision(saved.version);setFile(null);return 'Artwork version saved.';
  }
  async function change(values:Record<string,unknown>,message:string) {
    await put('/artwork',{...values,id,basis:library?.basis});return message;
  }
  return <section className="card stack" aria-label="Artwork library"><h2>Artwork library</h2>
    <fieldset className="stack" disabled={busy || !library}>
      <Field label="Artwork"><select value={id} onChange={e=>{setId(e.target.value);setRevision('');setRenamed('');setBrief('');setScene('');setFile(null);}}>
        <option value="">New artwork</option>{library?.assets.map(a=><option key={a.id} value={a.id}>{a.title} · {a.kind}{a.archived?' · archived':''}</option>)}</select></Field>
      {!asset && <><Field label="Artwork title"><input value={title} maxLength={200} onChange={e=>setTitle(e.target.value)}/></Field>
        <Field label="Artwork type"><select value={kind} onChange={e=>{setKind(e.target.value as ArtworkBrief['kind']);setEntity('');}}>{['portrait','cover','reference'].map(k=><option key={k}>{k}</option>)}</select></Field>
        <Field label="Artwork subject"><select value={subject ? subject.kind+'/'+subject.id : ''} onChange={e=>setEntity(e.target.value)}>
          {choices.map(s=><option key={s.kind+'/'+s.id} value={s.kind+'/'+s.id}>{s.title} · {s.kind}</option>)}</select></Field></>}
      {asset && <><p>{library?.subjects.find(s=>s.id===asset.subject.id && s.kind===asset.subject.kind)?.title ?? asset.subject.id} · {asset.kind}</p>
        <Field label="Saved artwork version"><select value={version?.id ?? ''} onChange={e=>setRevision(e.target.value)}>
          {asset.versions.map((v,i)=><option key={v.id} value={v.id}>{i+1} · {v.brief.slice(0,70)}{v.id===selected?' · selected':''}</option>)}</select></Field>
        {version && <><p>{version.brief}{version.scene && ' · '+(library?.subjects.find(s=>s.kind==='scene' && s.id===version.scene)?.title ?? version.scene)}</p>
          {version.available ? <img style={{maxWidth:'min(100%, 22rem)',maxHeight:'25rem',objectFit:'contain'}} src={artworkImageUrl(version.id)} alt={asset.title}/> : <p>This archive includes the brief and receipt only.</p>}
          {version.receipt && <details><summary>Generation receipt</summary><p>{version.receipt.provider} · {version.receipt.model} · {version.receipt.costUsd===null?'Cost unreported':'USD '+version.receipt.costUsd}</p>
            <p>{version.receipt.route} · {version.receipt.requestId}</p><pre className="cover-brief">{version.receipt.prompt}</pre></details>}
          <div className="btn-row"><Button disabled={!version.available || asset.archived || selected===version.id} onClick={()=>work(()=>change({action:'select',version:version.id},'Selected version saved.'))}>
            {selected===version.id?'Selected version':asset.kind==='cover'?'Use for publication':'Use this version'}</Button>
            <Button disabled={!version.available} onClick={()=>work(async()=>{await downloadBookFile('/artwork/'+version.id+'/image',asset.title.replace(/[^\p{L}\p{N} -]/gu,'_')+'.'+version.mime.split('/')[1]);return 'Image downloaded.';})}>Download artwork</Button></div></>}
        <Field label="Rename artwork"><input value={renamed} maxLength={200} onChange={e=>setRenamed(e.target.value)}/></Field>
        <div className="btn-row"><Button disabled={!renamed.trim()} onClick={()=>work(()=>change({action:'rename',title:renamed.trim()},'Artwork renamed.'))}>Save artwork name</Button>
          <Button onClick={()=>work(()=>change({action:'archive',archived:!asset.archived},asset.archived?'Artwork restored.':'Artwork archived.'))}>{asset.archived?'Restore artwork':'Archive artwork'}</Button></div></>}
      {!asset?.archived && <><Field label="Version brief"><textarea rows={3} maxLength={4000} value={brief} onChange={e=>setBrief(e.target.value)}/></Field>
        {subject?.kind==='character' && <Field label="Appearance entering scene"><select value={scene} onChange={e=>setScene(e.target.value)}><option value="">Story opening</option>{library?.subjects.filter(s=>s.kind==='scene').map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></Field>}
        <Field label="Image file"><input type="file" accept={purpose==='cover'?'image/png':'image/png,image/jpeg,image/webp'} onChange={e=>setFile(e.target.files?.[0] ?? null)}/></Field>
        <div className="btn-row"><Button disabled={!canSave || !file} onClick={()=>work(()=>save(false))}>Import version</Button>
          <Button disabled={!canSave || !library?.ready} onClick={()=>work(()=>save(true))}>Generate version with OpenAI</Button></div>
        <p className="faint">{library?.ready?'Generation sends the brief and subject reference to the configured image endpoint. Provider charges apply.':library?.reason}</p></>}
    </fieldset>{error && <p role="alert">{error}</p>}<p role="status">{busy?'Saving…':notice}</p>
  </section>;
}

export function CharacterPortrait({id,scene}:{id:string;scene?:string}) {
  const {go,project}=useApp(),[image,setImage]=useState<{id:string;asset:string;title:string}|null>(null);
  useEffect(()=>{let active=true;setImage(null);
    get<typeof image>('/artwork/characters/'+encodeURIComponent(id)+'/portrait'+(scene?'?scene='+encodeURIComponent(scene):'')).then(v=>{if(active)setImage(v);}).catch(()=>{});
    return()=>{active=false;};
  },[id,scene,project?.dir]);
  return image && <figure><img src={artworkImageUrl(image.id)} alt={image.title} style={{maxWidth:'min(100%, 16rem)'}}/><figcaption><Button onClick={()=>go('covers',image.asset)}>Open portrait in artwork library</Button></figcaption></figure>;
}
