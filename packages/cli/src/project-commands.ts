import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GraphStore, initProject, loadProject, costSummary } from '@quillgon/core';
import { type CommandTable, args, flags, bold, dim, red, green, yellow, cyan, say, ask, projectDir, openEngine } from './command-context.js';

export const projectCommands = {
  init: {
    help: 'init <dir> [--title T] [--words 12000] [--offline | --codex] [--life | --memoir] [--about "Name"] [--born 1948]   Create a new book (OpenAI API by default); --life or --memoir for a true story, --about for someone else\'s life\n        init <dir> --guide [--preset coaching|finance|self-help] [--reader "…"] [--promise "…"] [--where UK] [--about "Your name"]   A guide that teaches what you know',
    async run() {
      const dir = args[0] ?? (await ask('Folder for the new book:', 'my-book'));
      const title = (flags.title as string) ?? (await ask('Title:', path.basename(dir)));
      const kind = flags.guide ? 'guide' : flags.memoir ? 'memoir' : flags.life ? 'life-story' : 'novel';
      const text = (k: string) => (typeof flags[k] === 'string' ? (flags[k] as string) : undefined);
      const preset = ['coaching', 'finance', 'self-help', 'general'].includes(text('preset') ?? '') ? (text('preset') as 'coaching' | 'finance' | 'self-help' | 'general') : undefined;
      const store = await initProject(dir, {
        title,
        target_words: Number(flags.words) || undefined,
        offline: !!flags.offline,
        codex: !!flags.codex,
        kind,
        subject_name: typeof flags.about === 'string' ? flags.about : undefined,
        life: typeof flags.born === 'string' ? { born: flags.born } : {},
        ...(kind === 'guide' ? { guide: { ...(preset ? { preset } : {}), reader: text('reader') ?? '', promise: text('promise') ?? '', jurisdiction: text('where') ?? '' } } : {}),
      });
      say(green(`Created ${store.dir}`));
      if (kind === 'novel') say(`Next: ${cyan(`quillgon spark --dir ${dir}`)} to develop an idea, or ${cyan(`quillgon intent --dir ${dir}`)} if you have a premise.`);
      else if (kind === 'guide') say(`Next: ${cyan(`quillgon research --dir ${dir}`)} to see what is already on your shelf, then ${cyan(`quillgon session --dir ${dir}`)} for your first interview.`);
      else say(`Next: ${cyan(`quillgon session --dir ${dir}`)} to start the first interview with your ghostwriter.`);
      store.close();
    },
  },

  validate: {
    help: 'validate [dir]   Check every file against its schema and every reference',
    run() {
      const dir = args[0] ?? projectDir();
      const { project, issues } = loadProject(dir);
      const errors = issues.filter((i) => i.severity === 'error');
      for (const i of issues) say(`${i.severity === 'error' ? red('error') : yellow('warn ')} ${i.file}${i.path ? dim(` › ${i.path}`) : ''}: ${i.message}`);
      say(errors.length ? red(`\n${errors.length} error(s)`) : green(`✓ ${project.book.title}: ${project.scenes.size} scenes, ${project.characters.size} characters, ${project.threads.size} threads, ${project.plotPoints.size} plot points`));
      if (errors.length) process.exitCode = 1;
    },
  },

  index: {
    help: 'index [--snapshot]   Rebuild the SQLite index from files',
    run() {
      const store = GraphStore.open(projectDir());
      const snap = store.index!.snapshot();
      if (flags.snapshot) say(JSON.stringify(snap, null, 2));
      else say(green(`✓ index rebuilt: ${snap.entities.length} entities, ${snap.refs.length} refs, ${snap.facts.length} facts, ${snap.embedded} scene embeddings`));
      store.close();
    },
  },

  status: {
    help: 'status   Word count, scenes by status and sync state, health',
    run() {
      const store = GraphStore.open(projectDir());
      const p = store.project;
      const sync = store.sync();
      const words = [...p.scenes.values()].reduce((n, s) => n + (s.prose?.meta.word_count ?? 0), 0);
      say(`${bold(p.book.title)}  ${dim(p.book.genre)}`);
      say(`Stage: ${cyan(p.book.stage)}   Words: ${words.toLocaleString('en')} / ${p.book.target_words.toLocaleString('en')}`);
      const badge = { in_sync: green('in sync'), card_ahead: yellow('card ahead'), prose_ahead: yellow('prose ahead'), conflict: red('conflict'), unwritten: dim('unwritten') };
      for (const a of p.structure.acts) {
        say(`\n${bold(a.title || a.id)}`);
        for (const ch of a.chapters) {
          say(`  ${ch.title || ch.id}`);
          for (const s of ch.scenes) {
            const sc = p.scenes.get(s)!;
            say(`    ${s.padEnd(5)} ${sc.card.title.padEnd(28)} ${dim(sc.card.pov.padEnd(8))} ${sc.card.status.padEnd(9)} ${sc.card.lock !== 'none' ? '🔒 ' : '   '}${badge[sync.get(s)!.state]}`);
          }
        }
      }
      const h = p.book.health;
      say(`\nContinuity issues: ${h.open_continuity_issues}   Voice warnings: ${h.voice_warnings}   Last reader run: ${h.last_reader_run ?? 'never'}`);
      store.close();
    },
  },

  estimate: {
    help: 'estimate   Price a full first draft before writing',
    run() {
      const e = openEngine();
      const r = e.estimate();
      for (const l of r.lines) say(`  ${l.stage.padEnd(40)} ${dim(l.model.padEnd(20))} ${String(l.calls).padStart(4)} calls  $${l.cost_usd.toFixed(2)}`);
      say(bold(`  Total ≈ $${r.total_usd.toFixed(2)}`) + dim(` for ${r.scenes_to_write} scenes (~${r.words_to_write.toLocaleString('en')} words)`));
    },
  },

  costs: {
    help: 'costs   What has been spent so far (reports/costs.jsonl)',
    run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      const s = costSummary(store);
      for (const [a, v] of Object.entries(s.by_agent)) say(`  ${a.padEnd(24)} ${String(v.calls).padStart(4)} calls  $${v.cost_usd.toFixed(4)}`);
      say(bold(`  Total $${s.total_usd.toFixed(4)} over ${s.calls} calls`));
    },
  },

  export: {
    help: 'export [--format md|docx|epub|pdf] [--edition approved|working]   Export the approved edition, or a working manuscript',
    async run() {
      const { exportManuscript, writeApprovedExport, PublicationFormat } = await import('@quillgon/server');
      const { approvedEdition } = await import('@quillgon/core');
      const store = GraphStore.open(projectDir(), { noIndex: true });
      try {
        const format = PublicationFormat.parse(flags.format ?? 'md');
        const edition = flags.edition ?? (Object.keys(approvedEdition(store.dir).accepted).length ? 'approved' : 'working');
        if (edition !== 'approved' && edition !== 'working') throw new Error('Choose the approved or working edition.');
        if (edition === 'working' && format === 'pdf') throw new Error('Approve the reading copy before exporting a PDF.');
        const r = edition === 'approved' ? await writeApprovedExport(store, format) : exportManuscript(store, format as 'md' | 'docx' | 'epub');
        say(green(`✓ ${r.file}`));
      } finally { store.close(); }
    },
  },

  log: {
    help: 'log   History (every accepted change is a commit)',
    async run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      for (const c of await store.repo.log(Number(flags.n) || 30)) say(`${dim(c.hash.slice(0, 7))} ${c.date.slice(0, 16).replace('T', ' ')}  ${c.message}`);
    },
  },

  branch: {
    help: 'branch [name|switch <name>|merge <name>|delete <name>]   "What if" branches',
    async run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      const [a, b] = args;
      if (!a) {
        const r = await store.repo.branches();
        for (const x of r.all) say(`${x === r.current ? green('* ') : '  '}${x}`);
      } else if (a === 'switch') await store.repo.switchBranch(b);
      else if (a === 'merge') say(await store.repo.merge(b));
      else if (a === 'delete') await store.repo.deleteBranch(b);
      else (await store.repo.createBranch(a), say(green(`✓ On new what-if "${a}"`)));
    },
  },

  serve: {
    help: 'serve [--port 4317]   Run the local API (and the UI if built)',
    async run() {
      const { NovelServer } = await import('@quillgon/server');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const staticDir = path.resolve(here, '../../../apps/desktop/dist');
      const server = new NovelServer({ staticDir });
      const dir = (flags.dir as string) ?? args[0];
      if (dir) server.open(dir);
      const bind = process.env.QUILLGON_CONTAINER === '1' ? '0.0.0.0' : '127.0.0.1';
      const port = await server.listen(flags.port === undefined ? 4317 : Number(flags.port), bind);
      say(`${green('●')} Quillgon on ${bold(`http://127.0.0.1:${port}`)}${dir ? dim(`  (${path.resolve(dir)})`) : ''}`);
    },
  },
} satisfies CommandTable;
