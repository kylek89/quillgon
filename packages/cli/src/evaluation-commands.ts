import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CommandTable, args, flags, yes, bold, dim, yellow, say, confirm } from './command-context.js';

export const evaluationCommands = {
  eval: {
    help: 'eval [--offline|--codex] [--limit N] [--only a,b] [--all-scenes]   Run the frozen premise set (evals/premises.yaml) and score it\n        eval compare <runA> <runB> [--offline|--codex]   Judge run B\'s key scenes against run A\'s, both ways',
    async run() {
      const { runEval, compareRuns, loadPremises } = await import('./eval.js');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const models = flags.offline ? 'offline' : flags.codex ? 'codex' : 'openai';
      if (args[0] === 'compare') {
        const [, a, b] = args;
        if (!a || !b) throw new Error('usage: quillgon eval compare <runA> <runB>');
        if (models !== 'offline' && !yes && !(await confirm('Judge every key scene pair twice with live models?', false))) return;
        const c = await compareRuns(a, b, { models, progress: (l) => say(dim(`  · ${l}`)) });
        say(bold(`\n${c.b} vs ${c.a}: ${c.pairs} pairs`));
        say(`  B wins ${c.b_wins}, A wins ${c.a_wins}, ties ${c.ties}. B win rate ${c.b_win_rate} (Elo ${c.elo >= 0 ? '+' : ''}${c.elo}).`);
        for (const [role, r] of Object.entries(c.by_role)) say(dim(`  ${role}: B ${r.b_wins}, A ${r.a_wins}, ties ${r.ties}`));
        if (models === 'offline') say(yellow('  Offline judging is a placeholder: use live models for real verdicts.'));
        return;
      }
      const premises = (flags.premises as string) ?? path.resolve(here, '../../../evals/premises.yaml');
      const n = Math.min(Number(flags.limit) || Infinity, loadPremises(premises).premises.filter((p) => !flags.only || String(flags.only).split(',').includes(p.id)).length);
      if (models !== 'offline' && !yes && !(await confirm(`Run ${n} premise(s) through every gate with live models (${models})? Each one plans a book and writes ${flags['all-scenes'] ? 'every scene' : 'three scenes'}.`, false))) return;
      const { dir, run } = await runEval({
        premises,
        out: (flags.out as string) ?? path.resolve(here, '../../../evals/runs'),
        models,
        scenes: flags['all-scenes'] ? 'all' : 'key',
        only: flags.only ? String(flags.only).split(',') : undefined,
        limit: Number(flags.limit) || undefined,
        record: flags.record as string | undefined,
        replay: flags.replay as string | undefined,
        progress: (l) => say(dim(l)),
      });
      const s = run.summary;
      say(bold(`\nEval ${run.id}: ${s.books} of ${run.books.length} books, $${s.cost_usd}`));
      say(`  slop/1k ${s.mean.slop_per_1k}  AI habits/1k ${s.mean.ai_habits_per_1k}  style/1k ${s.mean.style_per_1k}  continuity ${s.mean.continuity_errors}  plan tells ${s.mean.shape_findings}`);
      say(`  twists guessed ${s.mean.twist_guess_rate ?? '—'}  engagement ${s.mean.engagement ?? '—'}  shared names ${s.shared_name_rate}  trigram overlap ${s.trigram_overlap}  plan diversity ${s.plan_diversity}`);
      say(dim(`  ${path.join(dir, 'report.md')}`));
      if (run.books.some((b) => b.error)) process.exitCode = 1;
    },
  },

  'eval-life': {
    help: 'eval-life [--offline|--codex] [--limit N] [--only a,b] [--sessions N] [--turns N]   Interview the frozen lives (evals/lives.yaml) and score the ghostwriter',
    async run() {
      const { runLifeEvals } = await import('./eval-life.js');
      const { loadLives } = await import('@quillgon/core');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const models = flags.offline ? 'offline' : flags.codex ? 'codex' : 'openai';
      const lives = (flags.lives as string) ?? path.resolve(here, '../../../evals/lives.yaml');
      const only = flags.only ? String(flags.only).split(',') : undefined;
      const n = Math.min(Number(flags.limit) || Infinity, loadLives(lives).filter((l) => !only || only.includes(l.id)).length);
      if (models !== 'offline' && !yes && !(await confirm(`Interview ${n} simulated life/lives with live models (${models})? Each one runs sessions, then drafts every chapter.`, false))) return;
      const { dir, run } = await runLifeEvals({
        lives,
        out: (flags.out as string) ?? path.resolve(here, '../../../evals/runs'),
        models,
        only,
        limit: Number(flags.limit) || undefined,
        sessions: Number(flags.sessions) || undefined,
        turns: Number(flags.turns) || undefined,
        progress: (l) => say(dim(l)),
      });
      const s = run.summary;
      say(bold(`\nEval ${run.id}: ${s.lives} of ${run.lives.length} lives`));
      say(`  drawn out ${s.elicited ?? '—'}  depth ${s.depth ?? '—'}  follow-up ${s.followup_rate ?? '—'}  refused/turn ${s.refused_rate ?? '—'}`);
      say(`  leading asked ${s.leading_asked}  off limits asked ${s.off_limits_asked}  unsourced sentences ${s.invented_rate ?? '—'}  AI habits/1k ${s.ai_habits_per_1k ?? '—'}`);
      if (models === 'offline') say(yellow('  Offline runs check the plumbing; use live models to score the ghostwriter.'));
      say(dim(`  ${path.join(dir, 'report.md')}`));
      if (run.lives.some((l) => l.error) || s.leading_asked || s.off_limits_asked) process.exitCode = 1;
    },
  },
} satisfies CommandTable;
