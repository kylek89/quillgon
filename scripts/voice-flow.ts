import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

export async function bookApi(page:Page,method:string,route:string,body?:unknown) {
  return page.evaluate(async args => {
    const token=document.querySelector<HTMLMetaElement>('meta[name="quillgon-token"]')!.content;
    const r=await fetch('/api'+args.route,{method:args.method,headers:{'content-type':'application/json','x-quillgon-token':token},body:args.body===undefined ? undefined : JSON.stringify(args.body)});
    if (!r.ok) throw new Error(args.route+' '+r.status+' '+await r.text());return r.json();
  },{method,route,body});
}
export const voiceLine='The blue lantern shines beside the water.';
export async function voiceFlow(page:Page, realRecognizer:boolean) {
  const origin=new URL(page.url()).origin;
  const speak:string[]=[];
  const listen=(r:import('playwright-core').Request) => {if (r.url().endsWith('/voice/read-aloud')) speak.push(r.postDataJSON().text);};
  page.on('request',listen);
  try {
    await bookApi(page,'PUT','/scenes/s01/prose',{body:'The first approved bell rang. Only the villagers heard its echo.'});
    const candidate=await bookApi(page,'GET','/edition/scenes/s01/candidate');await bookApi(page,'POST','/edition/scenes/s01/approve',{revision:candidate.revision});
    await bookApi(page,'PUT','/scenes/s01/prose',{body:'Only the working manuscript contains saffron.'});
    await page.goto(origin+'/#/reading');await page.getByRole('button',{name:'Read whole approved edition'}).click();
    const player=page.getByRole('complementary',{name:'Read aloud'});
    await player.getByText(/Windows speech|eSpeak NG|macOS speech/).waitFor();await player.getByRole('button',{name:'Pause reading'}).click();
    await page.goto(origin+'/#/scene/s01');await player.getByRole('button',{name:'Resume reading'}).click();await player.getByRole('button',{name:'Stop reading'}).click();
    assert.ok(speak.some(s=>s.includes('approved bell')));assert.ok(!speak.some(s=>s.includes('saffron')));
    const editor=page.locator('.cm-content');await editor.click();await page.keyboard.press('Control+Home');await page.keyboard.down('Shift');
    for(let i=0;i<4;i++) await page.keyboard.press('ArrowRight');await page.keyboard.up('Shift');
    await page.getByRole('button',{name:'Read selection aloud'}).click();await player.getByText(/Windows speech|eSpeak NG|macOS speech/).waitFor();
    assert.equal(speak.at(-1),'Only');await player.getByRole('button',{name:'Stop reading'}).click();
    await editor.click();await page.keyboard.press('Control+End');const status=await bookApi(page,'GET','/voice');assert.equal(status.local,true);
    assert.equal(status.provider,realRecognizer ? 'local' : 'offline');
    const received=page.waitForResponse(r=>r.url().endsWith('/api/dictate'),{timeout:90000});
    await page.getByRole('button',{name:'Dictate',exact:true}).click();await page.getByRole('button',{name:'Stop dictating'}).waitFor();
    await page.waitForTimeout(5300);
    await page.evaluate(()=>{location.hash='/dashboard';});
    const response=await received;assert.ok(response.ok(),await response.text());const result=await response.json();
    assert.match(result.raw,/lantern|water/i);
    await page.waitForURL('**/#/dashboard');await page.getByRole('heading',{name:"The Tidekeeper's Ledger"}).waitFor();
    await page.goto(origin+'/#/scene/s01');await page.waitForFunction(()=>/lantern|water/i.test(document.querySelector('.cm-content')?.textContent ?? ''));
    console.log('PASS: selected words and immutable approved playback, pause, cross-view resume and microphone capture saved on navigation via '+status.provider);
  } finally {page.off('request',listen);}
}
