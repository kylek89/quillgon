/**
 * Phase 7/8 acceptance in a real browser, driving the UI only (offline models):
 *  A. The phase 5 ripple scenario: change what Mara knows in s04 from the knowledge grid,
 *     review the ripple, accept one card and reject the other, accept a prose diff,
 *     apply the round, and confirm it was committed.
 *  B. A new book from the welcome screen through every Build gate to a reader run.
 *
 *   pnpm build && pnpm tsx scripts/e2e-ui.ts
 */
import fs from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chromePath } from './browser.js';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.QUILLGON_BOOK_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ne-e2e-'));
process.env.QUILLGON_OFFLINE = '1';
const { NovelServer } = await import('@quillgon/server');
const server = new NovelServer({ staticDir: path.resolve(here, '..', 'apps', 'desktop', 'dist') });
const base = `http://127.0.0.1:${await server.listen(0)}`;
const api = async (p: string) => (await fetch(`${base}/api${p}`, { headers: { 'x-quillgon-token': server.token } })).json() as Promise<any>;
const browser = await chromium.launch({ executablePath: chromePath() });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
page.on('console', (m) => process.env.DBG && console.log('    console:', m.type(), m.text().slice(0, 200)));
page.on('response', async (q) => process.env.DBG && q.url().includes('/api/') && !q.url().includes('/events') && console.log('    res', q.request().method(), q.url().split('/api')[1], q.status()));
const step = (s: string) => console.log(`  ✓ ${s}`);
const until = async (fn: () => Promise<boolean>, what: string, ms = 20000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn()) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`timed out waiting for ${what}`);
};

try {
  // ---------------------------------------------------------------- A
  console.log('A. Ripple scenario in the UI');
  await page.goto(base);
  await page.getByRole('button', { name: 'Open the sample novella' }).click();
  await page.getByRole('heading', { name: "The Tidekeeper's Ledger" }).waitFor();
  step('opened the sample from the welcome screen');

  await page.goto(`${base}/#/characters/mara`);
  const row = page.locator('table.matrix tr', { hasText: 'Eliza Trevaskis holds the debts' });
  await row.getByRole('button', { name: 'Forget at s04' }).click();
  await page.getByText('2 scenes affected').waitFor();
  step('cleared a square in Mara’s knowledge grid; impact toast shows 2 scenes');
  await page.getByRole('button', { name: 'Review ripple' }).click();
  await page.getByText('2 affected scenes').waitFor();
  step('ripple review opened with 2 affected scenes');

  await page.getByRole('button', { name: /Review 2 scenes/ }).click();
  await until(async () => (await page.getByRole('option').filter({ hasText: 'Proposed' }).count()) === 2, 'proposals');
  await until(async () => (await page.locator('.review').getAttribute('data-busy')) === '', 'review to settle');
  step('reviser proposed card changes for both');

  await page.getByRole('option').filter({ hasText: 's06' }).click();
  await page.getByRole('button', { name: /^Accept/ }).first().waitFor();
  await page.waitForTimeout(300);
  if (process.env.DBG) console.log('    state:', await page.evaluate(() => JSON.stringify((document.querySelector('.review') as HTMLElement)?.dataset)));
  if (process.env.DBG) console.log('    active:', await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)));
  await page.keyboard.press('a');
  await page.getByText('Card accepted.').waitFor();
  await page.getByRole('option').filter({ hasText: 's11' }).click();
  await page.getByRole('button', { name: /^Reject/ }).click();
  await page.getByText('Card rejected').waitFor();
  step('accepted s06 (keyboard) and rejected s11 individually');

  await page.getByRole('option').filter({ hasText: 's06' }).click();
  await page.getByRole('button', { name: 'Revise the prose' }).click();
  await page.getByRole('button', { name: /Accept prose/ }).waitFor();
  if (!(await page.locator('.prose-diff del').count())) throw new Error('expected a prose diff with deletions');
  await page.getByRole('button', { name: /Accept prose/ }).click();
  await page.getByText('Prose accepted.').waitFor();
  step('reviewed and accepted the prose diff for s06');

  await page.getByRole('button', { name: /Apply round 1/ }).click();
  await page.getByText('Ripple complete').waitFor();
  const hist = await api('/history?limit=3');
  if (!hist[0].message.startsWith('Ripple round 1')) throw new Error(`last commit was "${hist[0].message}"`);
  const s06 = await api('/scenes/s06');
  if (s06.sync.state !== 'in_sync') throw new Error(`s06 is ${s06.sync.state}`);
  step(`round applied and committed: "${hist[0].message.split('\n')[0]}"`);

  // ---------------------------------------------------------------- B
  console.log('B. A new book through every gate in the UI');
  await page.evaluate(() => fetch('/api/init', { method: 'POST', headers: { 'content-type': 'application/json', 'x-quillgon-token': document.querySelector<HTMLMetaElement>('meta[name="quillgon-token"]')!.content }, body: JSON.stringify({ dir: '~/Novels/Glasshouse', title: 'The Glasshouse', target_words: 12000, offline: true }) }));
  await page.goto(`${base}/#/build`);
  await page.getByPlaceholder(/harbourmaster drowns/).fill('A glasshouse whose orchids are watered every night, though the house has been empty for a year.');
  const talk = page.getByLabel('Message the thinking partner');
  await talk.fill('It belongs to Ines Varga now. It should feel humid and hushed.');
  await talk.press('Enter');
  await page.locator('.cast-card', { hasText: 'Ines Varga' }).waitFor();
  const changes = await page.locator('.msg.partner .change').allTextContents();
  // The seed was typed but not saved: talking saves it rather than filing the message as the seed.
  if ((await api('/idea')).seed !== 'A glasshouse whose orchids are watered every night, though the house has been empty for a year.') throw new Error('typed seed was not saved before talking');
  if (!changes.includes('Tone written') || !changes.includes('Added Ines Varga') || !changes.some((c) => c.startsWith('Suggested:'))) throw new Error(`unexpected changes: ${changes}`);
  step('talked it through: the partner wrote the tone, added Ines to the cast and suggested an idea to sort');
  await page.locator('.msg.partner').last().getByRole('button', { name: 'Undo' }).click();
  await until(async () => (await page.locator('.cast-card', { hasText: 'Ines Varga' }).count()) === 0, 'undo to take Ines off the board');
  step('undid the turn: the board is back as it was');
  await page.getByRole('button', { name: 'Show me ideas' }).click();
  await until(async () => (await page.locator('article.idea').count()) > 3, 'ideas');
  await page.locator('article.idea').first().getByRole('button', { name: 'Keep' }).click();
  await until(async () => (await page.getByRole('button', { name: /Kept · 1/ }).count()) === 1, 'one kept idea');
  await page.locator('.rung').first().getByRole('button', { name: 'Draft options' }).click();
  await page.locator('.option-card').first().click();
  await page.getByRole('button', { name: 'Use this premise' }).click();
  await page.getByPlaceholder(/Cornwall, 1926/).waitFor();
  step('idea: diverged, kept an idea, chose a logline, handed it to the intent');
  await page.getByPlaceholder(/Cornwall, 1926/).fill('When Ines Varga inherits her grandmother’s glasshouse, she finds the orchids are watered every night by someone. Her neighbour Teo says the house has been empty for a year.');
  await page.getByRole('button', { name: 'Ask me what you need to know' }).click();
  const answers = page.locator('.card textarea:not(.prose)');
  await answers.first().waitFor();
  const n = await answers.count();
  for (let i = 0; i < n; i++) await answers.nth(i).fill(['grief and inheritance', 'Bittersweet', 'Never explain the watering.', 'Hushed and humid'][i] ?? 'Yes');
  await page.getByRole('button', { name: 'Draft the intent' }).click();
  await page.getByRole('button', { name: 'Approve and continue' }).click();
  await page.getByRole('heading', { name: 'Pin what must happen' }).waitFor();
  step('intent: interview answered, intent approved');

  await page.getByPlaceholder(/Jory confesses/).fill('Ines finds the watering can still wet at dawn');
  await page.getByRole('button', { name: 'Pin', exact: true }).click();
  await page.getByRole('button', { name: /Propose the turning points/ }).click();
  await page.getByRole('heading', { name: 'Proposed turning points' }).waitFor();
  while (await page.getByRole('button', { name: 'Accept', exact: true }).count()) {
    await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
    await page.waitForTimeout(150);
  }
  await page.getByRole('button', { name: 'Continue to structure' }).click();
  step('plot points: pinned one, accepted the proposals');

  await page.getByRole('button', { name: 'Propose three structures' }).click();
  await until(async () => (await page.locator('article.alt').count()) === 3, 'three structures');
  await page.getByRole('button', { name: 'Critique them first' }).click();
  await until(async () => (await page.locator('.alt-critique').count()) === 3, 'a critique of each structure');
  await page.locator('article.alt').nth(1).getByRole('button', { name: 'Pick this one' }).click();
  await page.getByText('Two ways to tell this chapter').waitFor();
  step('structure: three alternatives shown and critiqued, picked the unexpected one');

  await page.getByRole('button', { name: 'Propose two beat sequences' }).click();
  await until(async () => (await page.locator('article.alt').count()) === 2, 'two beat sequences');
  let releasePick!: () => void;
  const holdPick = new Promise<void>((resolve) => { releasePick = resolve; });
  await page.route('**/api/pipeline/pick-cards', async (route) => {
    await holdPick;
    await route.continue();
  }, { times: 1 });
  const pendingPick = page.waitForRequest('**/api/pipeline/pick-cards');
  await page.locator('article.alt').nth(0).getByRole('button', { name: 'Pick this one' }).click();
  await pendingPick;
  try {
    if (!(await page.getByRole('button', { name: 'Use defaults for the rest' }).isDisabled())) {
      throw new Error('Defaults are available while the selected chapter is still saving');
    }
  } finally {
    releasePick();
  }
  await page.getByRole('button', { name: 'Use defaults for the rest' }).click();
  await page.getByRole('heading', { name: 'Write the scenes' }).waitFor();
  step('cards: picked one chapter, defaulted the rest');

  await page.getByRole('button', { name: /Write all/ }).click();
  await page.getByRole('button', { name: 'Continue to review' }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await page.getByRole('button', { name: 'Run the first reader' }).click();
  await page.getByRole('heading', { name: 'Reader report' }).waitFor();
  await page.locator('svg.chart').waitFor();
  const proj = await api('/project');
  if (proj.book.stage !== 'complete') throw new Error(`stage is ${proj.book.stage}`);
  if (proj.totals.bySync.in_sync !== proj.totals.scenes) throw new Error('not every scene is in sync');
  step(`prose written (${proj.totals.scenes} scenes, all in sync) and the reader report rendered`);
  await page.screenshot({ path: path.join(process.env.QUILLGON_BOOK_HOME, 'e2e-final.png') });

  await page.goto(base + '/#/outline');
  await page.getByRole('button', { name: 'Erotic scene planner' }).click();
  await page.getByLabel('Enable for this adult novel').check();
  await page.getByLabel('Level of detail').fill('Fade to black');
  await page.getByLabel('Author boundaries').fill('End at the doorway.');
  await page.getByRole('button', { name: 'Save planner settings' }).click();
  const chapterOptions = page.getByLabel('Chapter', { exact: true });
  await chapterOptions.selectOption({ index: 1 });
  const participant = proj.characters[0].bio.name;
  const planning = page.getByRole('group', { name: 'Plan an encounter', exact: true });
  await planning.getByLabel(participant, { exact: true }).check();
  await planning.getByLabel(participant + '’s goal').fill('Negotiate a promise.');
  await planning.getByRole('button', { name: 'Compare two encounters' }).click();
  await planning.getByRole('radio', { name: 'A promise deferred' }).check();
  await planning.getByLabel('Why this encounter?').fill('Leave the question open.');
  await planning.getByRole('button', { name: 'Add chosen scene' }).click();
  await page.getByText('Encounter added to this chapter.', { exact: true }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: 'Erotic scene planner' }).click();
  const projectAfter = await api('/project');
  const chosen = projectAfter.scenes.find((s: any) => s.card.encounter?.reason === 'Leave the question open.');
  if (!chosen || chosen.chapter !== proj.structure.acts.flatMap((a: any) => a.chapters)[1].id) throw new Error('Encounter was not placed in the chosen chapter');
  await page.getByLabel('Review an existing scene').selectOption(chosen.id);
  if (await page.getByLabel('Reason for designation').inputValue() !== 'Leave the question open.') throw new Error('Encounter rationale was lost after reload');
  await page.getByRole('button', { name: 'Remove designation' }).click();
  await page.getByText('Scene plan saved.', { exact: true }).waitFor();
  step('encounter planner: enabled, compared two options, adopted in chapter two and removed designation after reload');
  const written = proj.scenes[0];
  await page.getByLabel('Review an existing scene').selectOption(written.id);
  await page.getByLabel('Intended relationship or plot change').fill('They choose to trust one another.');
  await page.getByRole('button', { name: 'Save encounter designation' }).click();
  await page.getByRole('button', { name: 'Compare draft with plan' }).click();
  await page.getByRole('button', { name: 'Approve this passage' }).click();
  await page.getByText('This exact passage is in the approved manuscript.').waitFor();
  await page.getByRole('button', { name: 'Remove designation' }).click();
  await page.getByRole('button', { name: 'Save encounter designation' }).waitFor();
  const approved = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Approved manuscript coverage' }) }).last();
  await approved.getByRole('button', { name: written.card.title, exact: true }).first().click();
  await approved.getByText('They choose to trust one another.', { exact: true }).waitFor();
  step('approved encounter: opened the original passage and purpose after removing the working designation');
  await page.getByRole('button', { name: 'Approved reading copy', exact: true }).click();
  await page.getByLabel('Approved scene').selectOption(written.id);
  const readThrough = page.getByLabel('Read through word');
  const fullCount = await readThrough.inputValue();
  await readThrough.fill('0');
  await page.getByLabel('Reader question', { exact: true }).fill('What happened?');
  await page.getByRole('button', { name: 'Find supporting passages' }).click();
  await page.getByText('No supporting passage found by this point.').waitFor();
  await readThrough.fill(fullCount);
  await page.getByText('Publish approved edition', { exact: true }).click();
  await page.getByLabel('Authorship disclosure').fill('Reviewed with the author.');
  await page.getByRole('button', { name: 'Save publication details' }).click();
  await page.getByText('Publication details saved.', { exact: true }).waitFor();
  const publicationDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'EPUB', exact: true }).click();
  if (!(await publicationDownload).suggestedFilename().endsWith('.epub')) throw new Error('Missing approved EPUB');
  step('reading copy: enforced the reader position, saved disclosure, downloaded the approved edition');
  await page.getByText('Scene versions and copies', { exact: true }).click();
  await page.getByLabel('Scene file', { exact: true }).selectOption(written.id);
  await page.getByLabel('Independent scene title').fill('Alternate opening');
  await page.getByRole('button', { name: 'Make independent copy' }).click();
  await page.getByText('Independent scene saved.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Read source of copy' }).click();
  await page.getByRole('heading', { name: written.card.title, exact: true, level: 3 }).waitFor();
  step('scene versions: made an independent draft and reopened its original source');
  await page.goto(base + '/#/characters/' + proj.characters[0].id);
  const dossier = page.getByRole('region', { name: 'Character dossier' });
  await dossier.getByRole('button', { name: 'Edit starting profile' }).click();
  await dossier.getByLabel('Height', { exact: true }).fill('170 cm');
  await dossier.getByRole('button', { name: 'Psychology', exact: true }).click();
  await dossier.getByLabel('Coping responses', { exact: true }).fill('Counts breaths.');
  await dossier.getByRole('button', { name: 'Voice', exact: true }).click();
  await dossier.getByLabel('Rhythm and sentence length').fill('Two short clauses.');
  await dossier.getByRole('button', { name: 'Save profile' }).click();
  await dossier.getByText('Starting profile saved.').waitFor();
  await dossier.getByLabel('Character at').selectOption(proj.scenes[1].id);
  await dossier.getByRole('button', { name: 'Edit changes at this scene' }).click();
  await dossier.getByLabel('Change rhythm and sentence length').check();
  await dossier.getByLabel('Rhythm and sentence length', { exact: true }).fill('Long, careful replies.');
  await dossier.getByLabel('Revert rhythm and sentence length before').selectOption(proj.scenes[3].id);
  await dossier.getByLabel('Reason for this change').fill('The interview changes how they answer.');
  await dossier.getByRole('button', { name: 'Save profile' }).click();
  await dossier.getByText('Leaving · Long, careful replies.', { exact: true }).waitFor();
  await page.reload();
  await dossier.getByRole('button', { name: 'Voice', exact: true }).click();
  await dossier.getByLabel('Character at').selectOption(proj.scenes[1].id);
  await dossier.getByText('Entering · Two short clauses.', { exact: true }).waitFor();
  await dossier.getByText('Leaving · Long, careful replies.', { exact: true }).waitFor();
  step('character dossier: saved physical and psychological traits, changed dialogue rhythm at one scene, and reopened both sides of the change');
  await dossier.getByLabel('Character at').selectOption(proj.scenes[3].id);
  await dossier.getByText('Two short clauses.', { exact: true }).waitFor();
  step('character dossier: the temporary voice expired at the chosen scene');
  await dossier.getByRole('button', { name: 'Beliefs and relationships' }).click();
  await page.getByRole('heading', { name: 'Story evidence', exact: true }).waitFor();
  await page.getByLabel('Perspective', { exact: true }).selectOption('author');
  await page.getByRole('button', { name: 'Add story evidence' }).click();
  await page.getByLabel('Entry type').selectOption('belief');
  await page.getByLabel('Held by', { exact: true }).selectOption(proj.characters[0].id);
  await page.getByLabel('Subject', { exact: true }).fill('The letter');
  await page.getByLabel('Property', { exact: true }).fill('Origin');
  await page.getByLabel('Value', { exact: true }).fill('Written by a friend');
  await page.getByLabel('First disclosed during').selectOption(proj.scenes[1].id);
  const evidencePassage = page.getByLabel('Source passage', { exact: true });
  await evidencePassage.waitFor();
  await page.getByLabel('Supporting words').fill((await evidencePassage.inputValue()).slice(0, 90));
  await page.getByRole('button', { name: 'Record evidence' }).click();
  await page.getByText('Evidence recorded.', { exact: true }).waitFor();
  await page.getByText('Origin · Written by a friend', { exact: true }).waitFor();
  await page.getByLabel('Perspective', { exact: true }).selectOption('character');
  await page.getByText('No entries at this boundary.', { exact: true }).waitFor();
  await page.getByLabel('Scene boundary').selectOption(proj.scenes[1].id);
  await page.getByText('Origin · Written by a friend', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Read cited passage' }).click();
  await page.getByRole('region', { name: 'Cited passage' }).locator('mark').waitFor();
  step('story evidence: recorded a belief, reopened its approved words and checked its disclosure boundary');
  await page.getByRole('button', { name: 'Story timeline', exact: true }).click();
  await page.getByLabel('Start in story time').fill('Day 2');
  await page.getByRole('button', { name: 'Save scene time' }).click();
  await page.getByText('Scene time saved.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Add story event' }).click();
  await page.getByLabel('What changed', { exact: true }).fill('The letter was hidden.');
  await page.getByLabel('Event start').fill('Day 1');
  await page.getByLabel('First disclosed to the reader').selectOption(proj.scenes[1].id);
  await page.getByRole('button', { name: 'Save event', exact: true }).click();
  await page.getByText('Story event saved.').waitFor();
  await page.getByLabel('Show events').selectOption('reader');
  await page.getByText('No events in this view.').waitFor();
  await page.getByLabel('Through the end of scene').selectOption(proj.scenes[1].id);
  await page.getByText('The letter was hidden.', { exact: true }).waitFor();
  step('story timeline: recorded an off-page event and reopened it at first disclosure');
  const currentEngine = server.engine!, originalReader = currentEngine.reader.bind(currentEngine);
  let releaseReader!: () => void;
  const gate = new Promise<void>(resolve => { releaseReader = resolve; });
  currentEngine.reader = async options => { await gate; return originalReader(options); };
  await page.getByRole('button', { name: 'Reader report', exact: true }).click();
  await page.getByRole('button', { name: 'Run reader', exact: true }).click();
  await until(async () => (await api('/activity')).some((r: { name: string; state: string }) => r.name === 'reader' && r.state === 'running'), 'reader activity');
  await page.getByRole('button', { name: 'Approved reading copy', exact: true }).click();
  const workingQuestion = page.getByLabel('Reader question', { exact: true });
  await workingQuestion.fill('Why did the witness look away?');
  releaseReader();
  await page.getByRole('region', { name: 'Notifications' }).getByText(/reader completed/).first().waitFor();
  if (!(await workingQuestion.evaluate(el => el === document.activeElement)) || await workingQuestion.inputValue() !== 'Why did the witness look away?') throw new Error('Run completion interrupted typing.');
  currentEngine.reader = originalReader;
  await page.getByRole('button', { name: 'Book activity', exact: true }).click();
  await page.getByRole('button', { name: /^reader ·/ }).first().click();
  const details = page.getByRole('region', { name: 'Run details' });
  await details.getByRole('button', { name: 'Call 1 · read', exact: true }).click();
  await details.getByText('Exact request', { exact: true }).click();
  await details.getByRole('region', { name: 'Call receipt' }).locator('pre').waitFor();
  await details.getByRole('button',{ name: 'Read recorded call context' }).click();
  await details.getByRole('region',{ name: 'Saved source' }).locator('mark').waitFor();
  step('book activity: finished a reader run while typing elsewhere and reopened the exact call');
  await page.getByRole('button', { name: 'Edit review', exact: true }).click();
  await page.getByLabel('Proposal title').fill('Review opening dialogue');
  const selectedProse = page.getByLabel('Working passage', { exact: true });
  await selectedProse.waitFor();
  const originalOpening = await selectedProse.inputValue();
  await page.getByLabel('Replacement text').fill(originalOpening + '\n\nShe waited for the answer.');
  await page.getByLabel('Review group', { exact: true }).fill('Opening dialogue');
  await page.getByRole('button', { name: 'Add passage to proposal' }).click();
  await page.getByRole('button', { name: 'Save for review' }).click();
  const reviewGroup = page.getByRole('region',{ name: 'Opening dialogue' });
  await reviewGroup.getByLabel('Decision note').fill('Keep her hesitation.');
  await reviewGroup.getByRole('button',{ name: 'Accept group' }).click();
  await reviewGroup.getByRole('status').filter({ hasText: 'Keep her hesitation' }).waitFor();
  await page.getByRole('button',{ name: 'All proposals' }).click();
  await page.getByRole('button',{ name: 'Review opening dialogue' }).click();
  await page.getByRole('status').filter({ hasText: 'Keep her hesitation' }).waitFor();
  step('edit review: staged a passage, accepted its group and reopened the decision');
  const modelServer = http.createServer((req, res) => {
    res.writeHead(req.url === '/v1/models' && req.headers.authorization === 'Bearer fixture-browser-key' ? 200 : 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'fixture-editor' }] }));
  });
  modelServer.listen(0, '127.0.0.1'); await once(modelServer, 'listening');
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Models and cost', exact: true }).click();
    const connections = page.getByRole('region', { name: 'Provider connections' });
    await connections.getByRole('button', { name: 'Add connection' }).waitFor();
    if (await connections.getByLabel('New vault passphrase').count()) {
      await connections.getByLabel('New vault passphrase').fill('browser fixture passphrase');
      await connections.getByRole('button', { name: 'Create device vault' }).click();
      await connections.getByRole('button', { name: 'Lock device vault' }).waitFor();
    }
    await connections.getByRole('button', { name: 'Add connection' }).click();
    await connections.getByLabel('Connection name').fill('Browser editing model');
    await connections.getByLabel('Provider base URL').fill('http://127.0.0.1:' + (modelServer.address() as { port: number }).port + '/v1');
    await connections.getByLabel('Connection model').fill('fixture-editor');
    await connections.getByLabel('Connection API key').fill('fixture-browser-key');
    await connections.getByRole('button', { name: 'Save connection' }).click();
    await connections.getByText('Connection saved.', { exact: true }).waitFor();
    await connections.getByRole('button', { name: 'Test connection' }).click();
    await connections.getByText('1 available model', { exact: true }).click();
    await connections.getByText('fixture-editor', { exact: true }).waitFor();
    await connections.getByLabel('Primary connection').selectOption({ label: 'Browser editing model' });
    await connections.getByRole('button', { name: 'Save task route' }).click();
    await connections.getByText('Task route saved.', { exact: true }).waitFor();
    await page.reload();
    await until(async () => !!(await connections.getByLabel('Primary connection').inputValue()), 'saved writer connection');
    step('provider connections: stored a device credential, discovered a local model, and reopened the writer route');
  } finally { modelServer.close(); }
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  const shelf = page.getByRole('region', { name: 'Library', exact: true });
  await shelf.getByLabel('Book', { exact: true }).selectOption(proj.book.book_id);
  await shelf.getByText('Manage series', { exact: true }).click();
  await shelf.getByLabel('New series title').fill('The crossing');
  await shelf.getByRole('button', { name: 'Create series' }).click();
  await shelf.getByLabel('Series', { exact: true }).selectOption({ label: 'The crossing' });
  await shelf.getByRole('button', { name: 'Preview membership change' }).click();
  await shelf.getByRole('button', { name: 'Apply membership change' }).click();
  await shelf.getByText('Series membership saved.', { exact: true }).waitFor();
  await shelf.getByText('Backups and recovery', { exact: true }).click();
  await shelf.getByLabel('Restore point name').fill('Browser recovery copy');
  await shelf.getByRole('button', { name: 'Create restore point' }).click();
  await shelf.getByText('Restore point saved.', { exact: true }).waitFor();
  const downloading = page.waitForEvent('download');
  await shelf.getByRole('button', { name: 'Download portable archive' }).click();
  const savedArchive = await downloading;
  if (!savedArchive.suggestedFilename().endsWith('.qga')) throw new Error('Portable download missing');
  await shelf.getByRole('button', { name: 'Check book integrity' }).click();
  await shelf.getByText(/0 damaged revisions/).waitFor();
  step('portable archive: created, downloaded and checked the current book');
  await shelf.getByText('Fork this book', { exact: true }).click();
  await shelf.getByLabel('New fork title').fill('The independent volume');
  await shelf.getByRole('button', { name: 'Create fork' }).click();
  await shelf.getByText('Independent book created.', { exact: true }).waitFor();
  const forkId = await shelf.getByLabel('Book', { exact: true }).inputValue();
  if (forkId === proj.book.book_id) throw new Error('The new book must have an independent identity');
  await shelf.getByRole('button', { name: 'Move book to Trash' }).click();
  await shelf.getByText('Book moved to Trash.', { exact: true }).waitFor();
  await shelf.getByRole('button', { name: 'Trash', exact: true }).click();
  await shelf.getByRole('button', { name: 'Restore book' }).click();
  await shelf.getByText('Book restored.', { exact: true }).waitFor();
  await shelf.getByRole('button', { name: 'Bookshelf', exact: true }).click();
  await shelf.getByLabel('Book', { exact: true }).selectOption(forkId);
  await shelf.getByRole('button', { name: 'Open selected book' }).click();
  await page.getByRole('heading', { name: 'The independent volume', exact: true }).waitFor();
  step('library: previewed series membership, forked the current book, restored its copy from Trash and opened it');
} catch (e) {
  console.error('Visible alerts:', await page.getByRole('alert').allTextContents());
  console.error('Visible status:', await page.getByRole('status').allTextContents());
  await page.screenshot({ path: path.join(os.tmpdir(), 'e2e-failure.png') });
  if (errors.length) console.error('Page errors:\n' + errors.join('\n'));
  console.error(`✗ ${(e as Error).message}\n  screenshot: ${path.join(os.tmpdir(), 'e2e-failure.png')}`);
  process.exitCode = 1;
}
if (errors.length) (console.error('Page errors:\n' + errors.join('\n')), (process.exitCode = 1));
await browser.close();
server.close();
process.exit(process.exitCode ?? 0);
