import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { type CommandTable, progress, args, flags, yes, bold, dim, red, green, yellow, cyan, say, ask, decide, confirm, openEngine } from './command-context.js';

export const writingCommands = {
  spark: {
    help: 'spark ["seed idea"] [--genre G]   Idea → premise: diverge, keep/discard, expand to logline, synopsis, cast',
    async run() {
      const e = openEngine();
      const I = e.ideation;
      const seed = args[0] ?? (I.board.seed || (await ask('A seed: a line, an image, a what-if:\n>')));
      I.start(seed, (flags.genre as string) ?? I.board.genre);
      for (let round = 1; ; round++) {
        say(dim(`\nAsking ${round === 1 ? 'four' : 'four more'} different minds…`));
        const b = await I.diverge();
        const fresh = b.pile.filter((i) => i.status === 'new');
        if (b.cliches.length && round === 1) say(dim(`Clichés to steer away from: ${b.cliches.slice(0, 8).join('; ')}`));
        for (const i of fresh) {
          say(`\n${cyan(i.kind)} ${dim(`${Math.round(i.probability * 100)}% typical · ${i.persona}`)}${i.near_cliche ? yellow(`  near “${i.near_cliche}”`) : ''}\n  ${i.text}`);
          const a = (await ask('[k]eep, [d]iscard, [s]kip?', i.near_cliche ? 's' : 'k')).toLowerCase();
          if (a.startsWith('k')) I.mark(i.id, 'kept');
          else if (a.startsWith('d')) I.mark(i.id, 'discarded');
        }
        const own = await ask('\nAdd an idea of your own (blank to go on):');
        if (own) I.addOwn(own);
        if (yes || !(await confirm('Another round?', false))) break;
      }
      for (const step of ['logline', 'paragraph', 'synopsis'] as const) {
        say(dim(`\nDrafting ${step} options…`));
        const b = await I.expand(step);
        const options = b[`${step}_options`];
        options.forEach((o, i) => say(`\n${cyan(`[${i}]`)} ${o}`));
        const pick = Number(await ask(`Pick a ${step}:`, '0'));
        I.choose(step, options[pick] ?? options[0]);
      }
      say(dim('\nCasting…'));
      const b = await I.expand('cast');
      for (const c of b.cast) say(`  ${bold(c.name)} ${dim(c.role)}  wants ${c.want}; needs ${c.need}`);
      if (await confirm('Use this premise and cast?')) {
        await I.finish();
        say(green('✓ Premise written to intent.md.') + ` Next: ${cyan('quillgon intent')}`);
      }
    },
  },

  talk: {
    help: 'talk ["message"] [--about logline|ending|cast:<id>]   Talk the idea through; what you settle is written onto the idea board',
    async run() {
      const e = openEngine();
      const I = e.ideation;
      const about = typeof flags.about === 'string' ? flags.about : null;
      const show = (b: typeof I.board) => {
        const t = b.talk[b.talk.length - 1];
        say(`\n${cyan('partner')} ${t.text}`);
        for (const ch of t.changes) say(dim(`  · ${ch.label}`));
      };
      if (args.length) return void show(await I.talk(args.join(' '), about));
      say(dim('Talk it through. Everything you settle goes onto the idea board. "undo" takes back the last reply\'s changes; a blank line stops.'));
      for (;;) {
        const m = await ask(`\n${bold('you')}`);
        if (!m) break;
        if (m === 'undo') {
          const turn = I.board.talk.findLastIndex((t) => t.role === 'partner' && !t.undone && t.changes.length);
          if (turn < 0) say(dim('Nothing to undo.'));
          else say(dim(`Undone: ${I.board.talk[turn].changes.map((c) => c.label).join('; ')}`)), I.undoTalk(turn);
          continue;
        }
        show(await I.talk(m, about));
      }
      const b = I.board;
      for (const [label, v] of [['One sentence', b.logline], ['Tone', b.tone], ['Ending', b.ending], ['Cast', b.cast.map((c) => c.name).join(', ')]] as const) if (v) say(`${bold(label)}  ${v}`);
      for (const q of b.open) say(yellow(`? ${q}`));
      say(dim(`\nNext: ${cyan('quillgon spark')} to grow it, or open the Idea step in the app.`));
    },
  },

  research: {
    help: 'research ["what to look into"] [--deep]   Find the books on your shelf, reader questions and sourced facts\n        research add <file.md|.txt>   Read your own material (notes, talks, course pages)\n        research show                 What research has found',
    async run() {
      const e = openEngine();
      const R = e.research;
      const lib = () => e.store.project.research;
      if (args[0] === 'add') {
        const file = args[1];
        if (!file) throw new Error('usage: quillgon research add <file.md|.txt>');
        const name = path.basename(file).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+/, '');
        const r = await R.addMaterial(/\.(md|txt)$/.test(name) ? name : `${name}.txt`, fs.readFileSync(file, 'utf8'));
        return void say(green(`✓ Read ${name}: ${r.evidence} facts quoted from it, ${r.gaps} questions for you`));
      }
      if (args[0] === 'show') {
        const l = lib();
        if (l.positioning) say(`${bold('Where the book sits')}\n  ${l.positioning}`);
        say(bold(`\nThe shelf (${l.comps.length})`));
        for (const c of l.comps.filter((x) => x.status !== 'dismissed')) say(`  ${c.title}${c.authors.length ? dim(` · ${c.authors.join(', ')}`) : ''}${c.year ? dim(` (${c.year})`) : ''}${c.promise ? `\n    ${dim(c.promise)}` : ''}`);
        say(bold(`\nEvidence (${l.evidence.length})`));
        for (const x of l.evidence.filter((v) => v.status !== 'dismissed')) say(`  ${x.check === 'found' ? green('✓') : yellow('?')} ${x.claim}${dim(`  ${l.sources.find((s) => s.id === x.source)?.url || l.sources.find((s) => s.id === x.source)?.file || ''}`)}`);
        say(bold(`\nQuestions for you (${l.gaps.filter((g) => g.status === 'open').length} open)`));
        for (const g of l.gaps.filter((v) => v.status === 'open')) say(`  · ${g.question}`);
        return;
      }
      const depth = flags.deep ? 'deep' : 'quick';
      const can = R.canSearch();
      if (!can.ok) say(yellow(can.reason));
      const est = R.estimate(depth);
      if (can.ok && !yes && !(await confirm(`Run ${depth} research with ${est.model}? About ${est.searches} searches${est.subscription ? ' on your subscription' : `, roughly $${est.cost_usd}`}.`, true))) return;
      const run = await R.run({ brief: args.join(' ') || undefined, depth, progress: (l) => say(dim(`  · ${l}`)) });
      say(bold(`\nResearch ${run.status}: ${run.found.comps} books, ${run.found.evidence} facts, ${run.found.gaps} questions${run.cost_usd ? `, $${run.cost_usd}` : ''}`));
      if (run.error) say(yellow(`  ${run.error}`));
      say(dim('  quillgon research show'));
    },
  },

  session: {
    help: 'session [--minutes 30] [--speaker Name]   Life stories: an interview with your ghostwriter. Commands: /move, /forget, /off <answer>, /hard, /undo, /end',
    async run() {
      const e = openEngine();
      const I = e.interviews;
      if (e.store.book.kind === 'novel') return void say(yellow('Interviews are for life stories. Start one with quillgon init <dir> --life.'));
      const s0 = await I.start({ minutes: Number(flags.minutes) || undefined, speaker: typeof flags.speaker === 'string' ? flags.speaker : undefined });
      const show = (s: typeof s0) => {
        const t = s.turns[s.turns.length - 1];
        say(`\n${cyan('ghostwriter')} ${t.text}${t.technique ? dim(`  (${t.technique})`) : ''}`);
        for (const ch of t.changes) say(dim(`  · ${ch.label}`));
      };
      say(bold(`\n${s0.title}`));
      for (const a of s0.agenda) say(dim(`  ${a.done ? '✓' : '·'} ${a.topic}${a.why ? ` — ${a.why}` : ''}`));
      show(s0);
      say(dim('\nAnswer in your own words. /move to move on, /forget for "that\'s all I remember", /off <answer> to say something off the record, /hard if it is hard to talk about, /undo, /end (or a blank line) to finish.'));
      let s = s0;
      for (;;) {
        const m = await ask(`\n${bold('you')}`);
        if (!m || m === '/end') break;
        if (m === '/undo') {
          const turn = s.turns.findLastIndex((t) => t.role === 'ghostwriter' && !t.undone && t.changes.length);
          if (turn < 0) say(dim('Nothing to undo.'));
          else (s = I.undo(s.id, turn)), say(dim(`Undone: ${s.turns[turn].changes.map((c) => c.label).join('; ')}`));
          continue;
        }
        const [, cmd, rest] = m.match(/^\/(move|forget|off|hard)\b\s*(.*)$/) ?? [];
        const signal = cmd ? ({ move: 'move-on', forget: 'dont-remember', off: 'off-record', hard: 'hard' } as const)[cmd as 'move'] : null;
        s = await I.answer(s.id, { text: cmd ? rest : m, signal });
        show(s);
      }
      const done = await I.end(s.id);
      say(`\n${bold(done.title)}\n${done.summary}`);
      say(dim(`${e.store.project.stories.size} stories, ${e.store.project.questions.questions.filter((q) => q.status === 'queued').length} questions queued for next time.`));
    },
  },

  intent: {
    help: 'intent   Interview: answer a few questions, approve the intent',
    async run() {
      const e = openEngine();
      const premise = (flags.premise as string) ?? (e.store.project.intent.premise || (await ask('Your premise, in a paragraph:\n>')));
      say(dim('Thinking about what to ask…'));
      const q = await e.pipeline.interview(premise);
      const answers: { question: string; answer: string }[] = [];
      for (const question of q.questions) answers.push({ question, answer: await ask(`\n${bold(question)}\n>`) });
      const r = q.intent ? q : await e.pipeline.interview(premise, answers);
      say(`\n${bold('Intent')}\n${YAML.stringify(r.intent)}`);
      if (await confirm('Approve this intent?')) {
        await e.pipeline.approveIntent(r.intent!);
        say(green('✓ Intent approved.') + ` Next: ${cyan('quillgon plan')}`);
      }
    },
  },

  plan: {
    help: 'plan [--pick N]   Plot points (pin, propose, accept) then three structure alternatives',
    async run() {
      const e = openEngine();
      const pl = e.pipeline;
      const p = e.store.project;
      if (['idea', 'intent', 'plot-points'].includes(p.book.stage)) {
        say(bold('Plot points'));
        while (!yes) {
          const d = await ask('Pin an event that must happen (blank to continue):');
          if (!d) break;
          const act = Number(await ask('  Which act?', '1'));
          const pp = pl.pinPlotPoint({ description: d, position: { act } });
          say(green(`  pinned ${pp.id}`));
        }
        say(dim('Proposing turning points…'));
        const { created, needs_decision } = await pl.proposePlotPoints();
        for (const id of created) {
          const pp = e.store.project.plotPoints.get(id)!;
          say(`\n${bold(pp.title || pp.id)} ${dim(`act ${pp.position.act ?? '?'}`)}\n${pp.description}`);
          const a = (await decide('[a]ccept, [r]eject, [e]dit?', 'a')).toLowerCase();
          if (a.startsWith('r')) pl.rejectPlotPoint(id);
          else if (a.startsWith('e')) pl.acceptPlotPoint(id, { description: await ask('  New description:', pp.description) });
          else pl.acceptPlotPoint(id);
        }
        for (const n of needs_decision) say(yellow(`  ? ${n}`));
        await pl.finishPlotPoints();
      }
      if (e.store.book.stage === 'structure') {
        say(bold('\nStructure') + dim(' — three alternatives'));
        let alts = await pl.proposeStructures();
        for (;;) {
          alts.alternatives.forEach((a, i) => {
            say(`\n${cyan(`[${i}]`)} ${bold(a.label)} ${dim(a.kind)}\n${a.rationale}`);
            for (const act of a.acts) say(`    ${act.title}: ${act.chapters.map((c) => c.title).join(' · ')}`);
          });
          const pick = (flags.pick as string) ?? (await decide('\nPick one (number), or [m]ore:', '0'));
          if (pick.startsWith('m')) {
            alts = await pl.proposeStructures({ more: true });
            continue;
          }
          const alt = await pl.pickStructure(Number(pick));
          say(green(`✓ Structure: ${alt.label}.`) + ` Next: ${cyan('quillgon cards all')}`);
          break;
        }
      }
    },
  },

  cards: {
    help: 'cards <chapter|all> [--default]   Two beat sequences per chapter; pick one',
    async run() {
      const e = openEngine();
      const pl = e.pipeline;
      const target = args[0] ?? 'all';
      if (flags.default) {
        const ids = await pl.defaultCards(progress);
        return say(green(`✓ ${ids.length} scene cards (first alternative for every remaining chapter)`));
      }
      const chapters = target === 'all' ? pl.chapters().filter((c) => !c.scenes.length) : pl.chapters().filter((c) => c.id === target);
      for (const ch of chapters) {
        say(`\n${bold(ch.title || ch.id)} ${dim(ch.summary)}`);
        const out = await pl.proposeCards(ch.id);
        out.alternatives.forEach((a, i) => {
          say(`\n${cyan(`[${i}]`)} ${bold(a.label)} ${dim(a.kind)} — ${a.rationale}`);
          for (const card of a.cards) say(`    ${card.id} ${bold(card.title)} ${dim(`(${card.pov} @ ${card.location})`)}\n      ${card.beats.join(' → ')}`);
        });
        const pick = (await decide('Pick (number), or [d]efault for all remaining:', '0')).toLowerCase();
        if (pick.startsWith('d')) {
          await pl.pickCards(ch.id, 0);
          await pl.defaultCards(progress);
          break;
        }
        await pl.pickCards(ch.id, Number(pick));
      }
      say(green('✓ Cards written.') + ` Next: ${cyan('quillgon write all')}`);
    },
  },

  write: {
    help: 'write <scene|chapter|all>   Write prose (writer → voice → banned → humaniser → extraction)',
    async run() {
      const e = openEngine();
      const t = args[0] ?? 'all';
      const pl = e.pipeline;
      const report = (r: Awaited<ReturnType<typeof pl.writeScene>>) => {
        say(`${green('✓')} ${r.scene} ${r.words} words${r.style?.voiceFlags.length ? `, ${r.style.voiceFlags.length} voice fixes` : ''}`);
        for (const c of r.extraction.contradictions) say(red(`   ⚑ ${c.field}: card says ${c.card_says}; prose says ${c.prose_says}`));
        for (const n of r.needs_decision) say(yellow(`   ? ${n}`));
      };
      if (e.store.project.scenes.has(t)) return report(await pl.writeScene(t, { progress }));
      const chapters = t === 'all' ? pl.chapters() : pl.chapters().filter((c) => c.id === t);
      if (!chapters.length) throw new Error(`no scene or chapter "${t}"`);
      for (const ch of chapters) for (const r of await pl.writeChapter(ch.id, { progress })) report(r);
    },
  },
} satisfies CommandTable;
