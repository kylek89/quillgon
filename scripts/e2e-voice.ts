import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { NovelServer } from '@quillgon/server';
import { chromePath } from './browser.js';
import { voiceFlow,voiceLine } from './voice-flow.js';

process.env.QUILLGON_BOOK_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'quillgon-voice-flow-'));
process.env.QUILLGON_OFFLINE='1';process.env.QUILLGON_OFFLINE_TRANSCRIPT=voiceLine;
const server=new NovelServer({staticDir:path.resolve('apps/desktop/dist')});
const base='http://127.0.0.1:'+await server.listen(0);
const browser=await chromium.launch({executablePath:chromePath(),args:['--no-sandbox','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
try {
  const page=await browser.newPage({permissions:['microphone']});await page.goto(base);await page.getByRole('button',{name:'Open the sample novella'}).click();
  await page.getByRole('heading',{name:"The Tidekeeper's Ledger"}).waitFor();await voiceFlow(page,false);
} finally {await browser.close();server.close();}
