import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import {
  analyseImpact,
  CharacterBio,
  CharacterVoice,
  Engine,
  mechanicalContinuity,
  PlotPoint,
  Ripple,
  SceneCard,
  sceneOrder,
  StateSnapshot,
  Structure,
  Thread,
  type Change,
  type RippleItem,
} from '@quillgon/core';
import { type CommandTable, progress, args, flags, bold, dim, red, green, yellow, cyan, say, decide, confirm, openEngine, showImpact, printDiff } from './command-context.js';

export const revisionCommands = {
  change: {
    help: 'change <entity>   Edit in $EDITOR, review impact, ripple it through (scene:s04, state:mara@s04, thread:x, plot:x, character:x, structure)',
    async run() {
      const e = openEngine();
      const change = await editEntity(e, args[0], true);
      if (!change) return say(dim('No change.'));
      const r = analyseImpact(e.store.project, change, e.store.index);
      say(bold(r.description));
      showImpact(r.impacts, e.store.book.ripple.hop_limit);
      if (!r.impacts.length) return void (await e.store.commit(`Edit: ${r.description}`));
      if (!(await confirm('\nStart the ripple?'))) return void (await e.store.commit(`Edit: ${r.description}`));
      await rippleLoop(e, await e.startRipple(change));
    },
  },

  ripple: {
    help: 'ripple [revert|abandon|list]   Continue the ripple in progress',
    async run() {
      const e = openEngine();
      if (args[0] === 'list') {
        for (const r of Ripple.list(e.store)) say(`${r.id}  ${r.state.padEnd(10)} ${r.description}`);
        return;
      }
      const r = e.ripple(flags.id as string | undefined);
      if (!r) return say(dim('No ripple in progress.'));
      if (args[0] === 'revert') return void (await r.revert(), say(green('✓ Reverted.')));
      if (args[0] === 'abandon') return void (r.abandon(), say('Abandoned.'));
      await rippleLoop(e, r);
    },
  },
} satisfies CommandTable;

// ------------------------------------------------------------------ $EDITOR change flow

export async function editEntity(e: Engine, ref: string | undefined, persist: boolean): Promise<Change | null> {
  if (!ref) throw new Error('which entity? e.g. scene:s04, state:mara@s04, thread:ledger, plot:pp-drowning, character:mara, structure');
  const store = e.store;
  const p = store.project;
  const [kind, rest = ''] = ref.includes(':') ? ref.split(/:(.*)/s) : [ref, ''];
  const edit = (value: unknown): unknown => {
    const file = path.join(os.tmpdir(), `novel-${kind}-${rest.replace(/\W/g, '_')}.yaml`);
    fs.writeFileSync(file, YAML.stringify(value, { lineWidth: 0 }));
    const editor = process.env.VISUAL || process.env.EDITOR || 'vi';
    const r = spawnSync(editor, [file], { stdio: 'inherit', shell: true });
    if (r.status !== 0) throw new Error(`${editor} exited with ${r.status}`);
    return YAML.parse(fs.readFileSync(file, 'utf8'));
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  switch (kind) {
    case 'scene': {
      const before = structuredClone(store.scene(rest).card);
      const after = SceneCard.parse({ ...(edit(before) as object), id: rest });
      if (same(before, after)) return null;
      store.saveCard(after);
      return { kind: 'card', scene: rest, before, after };
    }
    case 'state': {
      const [character, scene] = rest.split('@');
      const before = p.characters.get(character)?.state[scene] ?? StateSnapshot.parse({});
      const after = StateSnapshot.parse(edit(before));
      if (same(before, after)) return null;
      return persist ? e.editState(character, scene, after) : { kind: 'state', character, scene, before, after };
    }
    case 'thread': {
      const before = p.threads.get(rest) ?? null;
      const after = Thread.parse({ ...(edit(before ?? { id: rest, kind: 'arc' }) as object), id: rest });
      if (same(before, after)) return null;
      store.saveThread(after);
      return { kind: 'thread', before, after };
    }
    case 'plot': {
      const before = p.plotPoints.get(rest) ?? null;
      const after = PlotPoint.parse({ ...(edit(before ?? { id: rest, description: '' }) as object), id: rest });
      if (same(before, after)) return null;
      store.savePlotPoint(after);
      return { kind: 'plot', before, after };
    }
    case 'character': {
      const ch = p.characters.get(rest);
      if (!ch) throw new Error(`no character "${rest}"`);
      const v = edit({ bio: ch.bio, voice: ch.voice }) as { bio: unknown; voice: unknown };
      const bio = CharacterBio.parse({ ...(v.bio as object), id: rest });
      const voice = CharacterVoice.parse(v.voice);
      if (same(bio, ch.bio) && same(voice, ch.voice)) return null;
      const field = same(voice, ch.voice) ? 'bio' : 'voice';
      store.saveCharacter({ bio, voice });
      return { kind: 'character', character: rest, field };
    }
    case 'structure': {
      const before = sceneOrder(p);
      const st = Structure.parse(edit(p.structure));
      store.saveStructure(st);
      const after = sceneOrder(store.project);
      return same(before, after) ? null : { kind: 'reorder', before, after };
    }
  }
  throw new Error(`unknown entity kind "${kind}"`);
}

// ------------------------------------------------------------------ interactive ripple review

export async function rippleLoop(e: Engine, r: Ripple) {
  while (r.data.state === 'reviewing') {
    const round = r.round;
    say(`\n${bold(`Round ${round.n} of at most ${r.data.roundCap}`)} — ${r.data.description}`);
    for (const it of round.items.filter((i) => i.status === 'conflict')) await resolveConflict(r, it);
    if (r.data.state !== 'reviewing') break;
    if (round.items.some((i) => i.status === 'pending')) {
      say(dim('Asking the reviser about each flagged scene…'));
      await r.propose(undefined, progress);
    }
    for (const it of round.items) {
      if (it.status === 'no_change') say(`${dim('○')} ${it.scene} ${it.title}: ${dim(`no change — ${it.card?.justification}`)}`);
      if (it.status === 'error') say(red(`✗ ${it.scene}: ${it.error}`));
      if (it.status !== 'proposed') continue;
      say(`\n${yellow('●')} ${bold(`${it.scene} ${it.title}`)} ${dim(`hop ${it.hop}`)}\n  ${it.reasons.join('\n  ')}\n  ${cyan(it.card!.justification)}`);
      printDiff(YAML.stringify(it.card!.before), YAML.stringify(it.card!.after));
      const a = (await decide('[a]ccept, [r]eject?', 'a')).toLowerCase();
      if (a.startsWith('r')) r.reject(it.scene);
      else r.accept(it.scene);
    }
    if (round.items.some((i) => i.prose.status === 'pending')) {
      say(dim('\nRevising prose of accepted scenes (minimum change)…'));
      await r.proposeProse(undefined, progress);
    }
    for (const it of round.items.filter((i) => i.prose.status === 'proposed')) {
      say(`\n${bold(`Prose: ${it.scene} ${it.title}`)} ${dim(it.prose.summary)}`);
      printDiff(it.prose.before, it.prose.after ?? '', true);
      if ((await decide('[a]ccept, [r]eject?', 'a')).toLowerCase().startsWith('r')) r.rejectProse(it.scene);
      else r.acceptProse(it.scene);
    }
    for (const it of round.items.filter((i) => i.prose.status === 'locked')) say(yellow(`  ${it.scene}: prose is locked; its card moved ahead of it.`));
    await r.apply(progress);
    say(green(`✓ Round ${round.n} committed ${dim(round.commit?.slice(0, 7) ?? '')}`));
  }
  if (r.data.state === 'capped') {
    say(yellow(`\nStopped at the cascade cap (${r.data.roundCap} rounds). Still inconsistent:`));
    showImpact(r.data.remaining, 3);
  } else if (r.data.state === 'done') say(green('\n✓ Ripple complete.'));
  const issues = mechanicalContinuity(e.store.project);
  say(issues.length ? yellow(`Continuity: ${issues.length} mechanical issue(s). Run \`quillgon check\`.`) : green('Continuity: no mechanical issues.'));
}

async function resolveConflict(r: Ripple, it: RippleItem) {
  say(`\n${red('■ Conflict')} ${bold(`${it.scene} ${it.title}`)} is locked (${it.conflict!.lock}).\n  ${it.reasons.join('\n  ')}`);
  const a = (await decide('[u]nlock and include, [k]eep the lock and record the inconsistency, or [r]evert the original change?', 'k')).toLowerCase();
  await r.resolveConflict(it.scene, a.startsWith('u') ? 'unlock' : a.startsWith('r') ? 'revert' : 'keep');
}
