import { editEntity, rippleLoop } from './revision-commands.js';
import YAML from 'yaml';
import {
  analyseImpact,
  GraphStore,
  loadProject,
  mechanicalContinuity,
  sceneOrder,
  checkStyle,
  styleCheckOptions,
  fingerprint,
  obligationIssues,
  readEdits,
  suggestRules,
  suggestSheet,
} from '@quillgon/core';
import { type CommandTable, progress, args, flags, bold, dim, red, green, yellow, cyan, say, confirm, projectDir, openEngine, showImpact } from './command-context.js';

export const editorialCommands = {
  ledger: {
    help: 'ledger   Setups and payoffs: every clue, promise and question, and what is unpaid',
    run() {
      const p = loadProject(projectDir()).project;
      const order = sceneOrder(p);
      const os = [...p.obligations.values()].sort((a, b) => order.indexOf(a.setup_scene ?? '') - order.indexOf(b.setup_scene ?? ''));
      for (const o of os) say(`  ${(o.status === 'paid' ? green : o.status === 'dropped' ? dim : yellow)(o.status.padEnd(7))} ${dim(o.kind.padEnd(13))} ${(o.setup_scene ?? '—').padEnd(5)} → ${(o.payoff_scene ?? '—').padEnd(5)} ${o.description}`);
      if (!os.length) say(dim('  The ledger is empty. Cards add to it as they are planned.'));
      const issues = obligationIssues(p);
      for (const i of issues) say(`${i.severity === 'high' ? red('●') : yellow('●')} ${i.scene} ${i.message}`);
      if (issues.length) process.exitCode = 1;
    },
  },

  style: {
    help: 'style [check|learn|fit] [--scene s01]   Check prose against style.yaml; learn rules from your edits; fit the dials to your samples',
    run() {
      const store = GraphStore.open(projectDir());
      const p = store.project;
      const sub = args[0] ?? 'check';
      if (sub === 'fit') {
        const fp = fingerprint(p.style.samples);
        say(bold('Your samples') + dim(` (${fp.words} words)`));
        say(`  sentences ${fp.sentence_mean} ± ${fp.sentence_sd} words, dialogue ${Math.round(fp.dialogue_share * 100)}%, adverbs ${fp.adverbs_per_1000}/1k, em dashes ${fp.em_dashes_per_1000}/1k, ${fp.quotes} quotes, ${fp.spelling} spelling`);
        const next = suggestSheet(fp, p.style.sheet);
        say(`\n${bold('Suggested style.yaml')}\n${YAML.stringify(next)}`);
        if (flags.write) store.saveStyleSheet(next), say(green('✓ Written to style/style.yaml'));
        else say(dim('Pass --write to save it.'));
      } else if (sub === 'learn') {
        const edits = readEdits(store);
        const s = suggestRules(edits, p.style.sheet);
        say(dim(`${edits.length} hand edit(s) recorded.`));
        for (const x of s) say(`  ${cyan('+')} ${x.title} ${dim(`(${x.evidence})`)}`);
        if (!s.length) say(dim('  No repeated patterns yet.'));
      } else {
        let enforced = 0;
        for (const id of flags.scene ? [flags.scene as string] : sceneOrder(p)) {
          const prose = p.scenes.get(id)?.prose?.body;
          if (!prose) continue;
          const r = checkStyle(prose, p.style.sheet, styleCheckOptions(p));
          enforced += r.enforced;
          say(`${id.padEnd(5)} ${r.enforced ? red(`${r.enforced} enforced`) : green('clean')}  ${dim(`${r.guided} guided · ${r.stats.sentence_mean} words/sentence`)}`);
          if (flags.scene || flags.verbose) for (const v of r.violations.slice(0, 40)) say(`    ${v.kind === 'enforced' ? red('●') : yellow('○')} ${v.message}${v.text ? dim(`  “${v.text.slice(0, 50)}”`) : ''}`);
        }
        if (enforced) process.exitCode = 1;
      }
      store.close();
    },
  },

  critique: {
    help: 'critique [--scene s05]   Judge the plan before prose: structural tells, or how predictable one scene is',
    async run() {
      const e = openEngine();
      if (flags.scene) {
        const r = await e.predictability(flags.scene as string);
        say(`${bold(r.scene)} ${r.verdict === 'predictable' ? red(r.verdict) : r.verdict === 'expected' ? yellow(r.verdict) : green(r.verdict)} ${dim(`(${Math.round(r.score * 100)}% of the model's own guesses land on your turn)`)}`);
        for (const s of r.samples) say(`  ${s.similarity >= 0.3 ? yellow('≈') : dim('·')} ${s.text} ${dim(`p=${s.probability} sim=${s.similarity}`)}`);
        return;
      }
      const r = await e.critique();
      for (const f of [...r.mechanical, ...r.findings]) say(`${f.severity === 'high' ? red('●') : yellow('●')} ${bold(f.kind)} ${dim(f.where)}\n    ${f.evidence}\n    ${cyan('→')} ${f.suggestion}`);
      for (const s of r.strengths) say(green(`  + ${s}`));
      say(dim('\nWritten to reports/critique-latest.json'));
    },
  },

  sync: {
    help: 'sync   Reconciliation state of every scene',
    run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      for (const [id, s] of store.sync()) say(`${id.padEnd(6)} ${s.state === 'in_sync' ? green(s.state) : s.state === 'conflict' ? red(s.state) : yellow(s.state)}`);
    },
  },

  extract: {
    help: 'extract <scene>   Read an edited scene back into the graph ("your edit changed these facts")',
    async run() {
      const e = openEngine();
      const id = args[0];
      const r = await e.pipeline.reconcileProseEdit(id);
      if (r.presentationOnly) return say(green('✓ Wording only: nothing in the graph changed.'));
      say(bold('Your edit changed these facts:'));
      for (const f of r.extraction.diff.removed) say(red(`  - ${f.subject} ${f.predicate} ${f.object}`));
      for (const f of r.extraction.diff.added) say(green(`  + ${f.subject} ${f.predicate} ${f.object}`));
      if (!(await confirm('Update the card to match and ripple the change through the book?'))) return;
      const change = e.pipeline.acceptProseFacts(id);
      await rippleLoop(e, await e.startRipple(change));
    },
  },

  impact: {
    help: 'impact <entity>   Preview what a change would touch (no model calls)',
    async run() {
      const e = openEngine();
      const change = await editEntity(e, args[0], false);
      if (!change) return say(dim('No change.'));
      const r = analyseImpact(e.store.project, change, e.store.index);
      say(bold(r.description));
      showImpact(r.impacts, e.store.book.ripple.hop_limit);
      e.store.reload(); // discard
    },
  },

  read: {
    help: 'read [--act act-1] [--outline]   Simulated first reader: engagement, confusion, predictions, twist fairness',
    async run() {
      const e = openEngine();
      const r = await e.reader({ act: flags.act as string | undefined, mode: flags.outline ? 'outline' : 'prose', progress });
      say(`\n${bold('Engagement')}  mean ${r.mean_engagement}/5`);
      for (const x of r.engagement) say(`  ${x.scene.padEnd(5)} ${'█'.repeat(x.engagement * 2).padEnd(10)} ${dim(x.title)}`);
      say(`\n${bold('Predictions that landed early')}`);
      for (const p of r.predictions) say(`  ${yellow(p.guessed_in)} → revealed ${p.revealed_in} (${p.early_by} early): "${p.prediction}"`);
      if (!r.predictions.length) say(green('  None. No twist was called before its reveal.'));
      say(`\n${bold('Unresolved confusion')}`);
      for (const c of r.confusions.filter((c) => !c.resolved_in)) say(`  ${c.scene}: ${c.text}`);
      for (const b of r.boredom) say(red(`  Boredom run ${b.from} → ${b.to}`));
      if (r.twists?.length) say(`\n${bold('Twists')}`);
      for (const t of r.twists ?? []) say(`  ${t.verdict === 'good' ? green('✓') : t.verdict === 'unknown' ? dim('?') : yellow('●')} ${t.scene} ${t.what}: ${t.verdict}${t.fairness !== null ? dim(` (fair ${t.fairness}/5)`) : ''}${t.guessed ? dim(` guessed in ${t.guessed.guessed_in}`) : ''}`);
      say(dim(`\nWritten to reports/reader-${r.id}.md`));
    },
  },

  check: {
    help: 'check [--mechanical]   Continuity checks (mechanical, plus model on changed pairs)',
    async run() {
      if (flags.mechanical) {
        const p = loadProject(projectDir()).project;
        const issues = mechanicalContinuity(p);
        for (const i of issues) say(`${i.severity === 'high' ? red('●') : yellow('●')} ${i.scene} ${i.kind}: ${i.message}`);
        say(issues.length ? red(`${issues.length} issue(s)`) : green('✓ No mechanical continuity issues.'));
        if (issues.length) process.exitCode = 1;
        return;
      }
      const e = openEngine();
      const r = await e.continuity({ progress });
      for (const i of [...r.mechanical, ...r.model]) say(`${i.severity === 'high' ? red('●') : yellow('●')} ${i.scene} ${i.kind}: ${i.message}`);
      say(r.mechanical.length + r.model.length ? '' : green('✓ No continuity issues.'));
    },
  },

  voice: {
    help: 'voice   Repetition, overused openers, indistinguishable voices, banned patterns, AI writing habits per chapter',
    run() {
      const e = openEngine();
      const r = e.voice();
      for (const x of r.repeated_phrases.slice(0, 15)) say(`  "${x.phrase}" ×${x.count} ${dim(x.scenes.join(', '))}`);
      for (const x of r.overused_openers) say(`  opener "${x.opener}…" ×${x.count}`);
      for (const x of r.similar_voices) say(yellow(`  ${x.a} and ${x.b} sound alike (${x.similarity})`));
      for (const x of r.banned) say(red(`  ${x.scene}:${x.line} ${x.label} "${x.match}"`));
      say(bold(`\nAI writing habits: ${r.ai_habits.score} per 1,000 words`));
      for (const c of r.ai_habits.chapters) say(`  ${c.title || c.id}: ${c.score} ${dim(`(${c.strong} strong)`)}`);
      for (const t of r.ai_habits.top.slice(0, 6)) say(dim(`  ${t.rule} ×${t.count}  "${t.example}"`));
      for (const x of r.ai_habits.rhythm) say(yellow(`  ${x}`));
      say(`${r.warnings} warning(s)`);
    },
  },
} satisfies CommandTable;
