import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { _electron } from 'playwright-core';
import { synthesizeLocal } from '../packages/server/src/read-aloud.js';
import { bookApi,voiceFlow,voiceLine } from './voice-flow.js';

const [exe,profile,phase='verify']=process.argv.slice(2);
if (process.platform!=='win32' || !exe || !profile) throw new Error('Pass a packaged Windows executable and a disposable profile.');
const testHome=path.resolve(profile),root=path.resolve(exe,'..'), runtime=path.join(root,'resources/server/runtime');
fs.mkdirSync(testHome,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(path.join(runtime,'manifest.json'),'utf8'));
assert.ok(manifest.gitSha256 && manifest.nodeSha256);
const system=process.env.SystemRoot!,sysPath=[path.join(system,'System32'),path.join(system,'System32','WindowsPowerShell','v1.0')].join(';');
const env={...process.env,QUILLGON_BOOK_HOME:testHome,QUILLGON_DEVICE_HOME:testHome,QUILLGON_OFFLINE:'1'};
for (const key of Object.keys(env)) if (['path','node_options','electron_run_as_node','vite_dev_server_url','quillgon_project','quillgon_whisper_cmd','quillgon_whisper_model'].includes(key.toLowerCase())) delete (env as NodeJS.ProcessEnv)[key];
Object.assign(env,{Path:sysPath});
const witness='A harbour bell was recorded before the update.';
const sample=path.join(testHome,'Novels','The-Tidekeepers-Ledger'),wave=path.join(testHome,'input.wav');
if (phase!=='seed') fs.writeFileSync(wave,Buffer.from((await synthesizeLocal({text:voiceLine+' '+voiceLine})).audio,'base64'));
const args=['--user-data-dir='+path.join(testHome,'shell'),'--force-renderer-accessibility','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+wave];
if (phase!=='seed' && fs.existsSync(path.join(sample,'book.yaml'))) args.push('--book',path.join(sample,'book.yaml'));
const app=await _electron.launch({executablePath:path.resolve(exe),args,env:env as Record<string,string>,timeout:60000});
try {
  const page=await app.firstWindow();page.setDefaultTimeout(30000);
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/);
  if (phase==='seed' || !fs.existsSync(path.join(sample,'book.yaml'))) await page.getByRole('button',{name:'Open the sample novella'}).click();
  await page.getByRole('heading',{name:"The Tidekeeper's Ledger"}).waitFor();
  if (phase==='seed') {
    await bookApi(page,'PUT','/scenes/s01/prose',{body:witness});
    await bookApi(page,'POST','/providers',{name:'Windows offline test',provider:'openai-compatible',endpoint:'http://127.0.0.1:9/v1',model:'local-test',key:'disposable-install-probe'});
    fs.writeFileSync(path.join(testHome,'seeded'),'yes');console.log('PASS: clean launch, packaged Git and SQLite, saved scene and device credential');
  } else {
    if (phase!=='access') {
    if (fs.existsSync(path.join(testHome,'seeded'))) {
      const saved=await bookApi(page,'GET','/edition/scenes/s01/candidate');assert.equal(saved.record.passage,witness);
      const state=await bookApi(page,'GET','/providers');assert.ok(state.profiles.some((p:{name:string})=>p.name==='Windows offline test'));
      assert.ok(!JSON.stringify(state).includes('disposable-install-probe'));
    }
    await voiceFlow(page,true);
    await page.goto(new URL(page.url()).origin+'/#/reading');await page.getByText('Publish approved edition',{exact:true}).click();
    const epub=path.join(testHome,'approved.epub');
    await app.evaluate(({session},file)=>{
      (globalThis as typeof globalThis & {downloadDone?:Promise<string>}).downloadDone=new Promise(resolve=>{
        session.defaultSession.once('will-download',(_event,item)=>{item.setSavePath(file);item.once('done',(_event,state)=>resolve(state));});
      });
    },epub);
    await page.getByRole('button',{name:'EPUB',exact:true}).click();
    assert.equal(await app.evaluate(()=> (globalThis as typeof globalThis & {downloadDone?:Promise<string>}).downloadDone),'completed');
    assert.equal(fs.readFileSync(epub).toString('ascii',0,2),'PK');
    const lib=await bookApi(page,'GET','/library'),book=lib.books.find((b:{dir:string})=>path.resolve(b.dir)===sample).id;
    const point=await bookApi(page,'POST','/library/backups',{book,name:'Installed recovery drill'}), ed=await bookApi(page,'GET','/reading');
    const rev=ed.chapters.flatMap((ch:{scenes:{revision:string}[]})=>ch.scenes)[0].revision;
    fs.writeFileSync(path.join(sample,'edition/revisions',rev+'.json'),'{}');
    const issues=await bookApi(page,'GET','/library/integrity/'+book);assert.ok(issues.damaged.some((d:{revision:string})=>d.revision===rev));
    await bookApi(page,'POST','/library/archives/repair',{book,point:point.id,revision:rev});
    assert.equal((await bookApi(page,'GET','/library/integrity/'+book)).damaged.length,0);
    const interview=path.join(testHome,'Novels','Recording drill');
    await bookApi(page,'POST','/init',{dir:interview,title:'Recording drill',kind:'life-story',subject:'self',subject_name:'Harbour keeper',offline:true});
    await page.goto(new URL(page.url()).origin+'/#/sessions');await page.reload();
    await page.getByRole('button',{name:'Start',exact:true}).click();
    const completed:string[]=[];
    const capture=async(response:import('playwright-core').Response)=>{
      if(response.url().endsWith('/api/dictate') && response.ok())completed.push(String((await response.json()).raw ?? ''));
    };
    page.on('response',capture);
    await page.getByRole('button',{name:'Talk',exact:true}).click();
    await page.getByRole('button',{name:'Stop dictating'}).waitFor();
    // Exercise a real minute of the packaged recorder, its segment boundary and its final flush.
    await page.waitForTimeout(61500);
    await page.getByRole('button',{name:'Stop dictating'}).click();
    for(let i=0;i<120 && completed.filter(Boolean).length<2;i++)await page.waitForTimeout(500);
    assert.ok(completed.filter(v=>/lantern|water/i.test(v)).length>=2,JSON.stringify(completed));
    await page.getByRole('button',{name:'Send',exact:true}).click();await page.locator('.author-turn audio').first().waitFor();
    page.off('response',capture);
    const recordings=fs.readdirSync(path.join(interview,'audio','session-1'));assert.ok(recordings.length>=2);
    console.log('PASS: one minute of installed microphone dictation split, transcribed locally and retained with the interview answer');
    await bookApi(page,'POST','/open',{dir:sample});await page.reload();
    }
    await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setContentSize(1280,1024);w.webContents.setZoomFactor(4);});
    // Chromium applies the native window bounds and the zoom on separate frames.
    const fitted=await page.waitForFunction(()=>innerWidth===320 && innerHeight===256,undefined,{timeout:4000}).then(()=>true,()=>false);
    if(!fitted){
      const layout=await page.context().newCDPSession(page);
      await layout.send('Emulation.setDeviceMetricsOverride',{width:320,height:256,deviceScaleFactor:4,mobile:false});
    }
    assert.ok(await app.evaluate(({BrowserWindow})=>Math.abs(BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()-4)<0.0001));
    assert.deepEqual(await page.evaluate(()=>[innerWidth,innerHeight]),[320,256]);
    await page.goto(new URL(page.url()).origin+'/#/dashboard');
    await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();w.webContents.focus();});
    await page.getByRole('button',{name:'Continue writing',exact:true}).focus();
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const sizes=await page.evaluate(()=>({available:innerWidth,actual:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+2).slice(0,12).map(e=>e.tagName+'.'+e.className)}));assert.ok(sizes.actual<=sizes.available+2,JSON.stringify(sizes));
    if (phase==='verify' || phase==='access') {
      const probe=fs.readFileSync(path.resolve('scripts/windows-uia.ps1'),'utf8');
      const hwnd=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readUInt32LE(0));
      const native=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command','& {\n'+probe+'\n} -WindowHandle '+hwnd],{timeout:90000,windowsHide:true});
      let output='';native.stdout.on('data',b=>{output+=b;});native.stderr.on('data',b=>{output+=b;});
      const ended=new Promise<number|null>(resolve=>native.once('exit',resolve));
      try {
        for(let i=0;i<150 && native.exitCode===null && !output.includes('READY FOR READER');i++) await page.waitForTimeout(100);
        assert.ok(output.includes('READY FOR READER'),output);
        await page.goto(new URL(page.url()).origin+'/#/director');const composer=page.getByLabel('Message to the Director');
        await composer.fill('The witness still needs a voice.');await composer.focus();
        await bookApi(page,'POST','/quality/reader',{});assert.equal(await ended,0,output);
        assert.equal(await composer.inputValue(),'The witness still needs a voice.');assert.ok(await composer.evaluate(e=>e===document.activeElement));
        await page.goto(new URL(page.url()).origin+'/#/edits');await page.getByLabel('Proposal title').fill('Accessible passage review');
        const source=await page.getByLabel('Working passage',{exact:true}).inputValue();
        await page.getByLabel('Replacement text').fill(source+' A second bell answered.');
        await page.getByLabel('Review group',{exact:true}).fill('Second bell');await page.getByRole('button',{name:'Add passage to proposal'}).click();
        await page.getByRole('button',{name:'Save for review'}).click();
        const group=page.getByRole('region',{name:'Second bell'});
        await group.getByText(/^Original ·/).scrollIntoViewIfNeeded();await group.getByText(/^Proposed ·/).scrollIntoViewIfNeeded();
        assert.ok((await group.innerText()).includes('A second bell answered.'));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
        await group.getByLabel('Decision note').fill('The second bell marks the later hour.');
        await group.getByRole('button',{name:'Accept group'}).click();
        await group.getByRole('status').filter({hasText:'second bell marks'}).waitFor();
        await page.goto(new URL(page.url()).origin+'/#/director');assert.equal(await composer.inputValue(),'The witness still needs a voice.');
        console.log(output.trim());
      } finally {if(native.exitCode===null)native.kill();}
    }
    console.log('PASS: packaged local recognition and playback, approved EPUB, damaged citation recovery, and 400% zoom');
  }
} finally { await app.close(); }
