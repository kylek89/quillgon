import type { AgentSuite } from '../agents/contracts.js';
import type { GraphStore } from '../store.js';
import type { Change } from '../impact.js';
import { analyseImpact } from '../impact.js';
import { Pipeline } from './pipeline.js';
import { Ripple } from './ripple.js';
import { runContinuity } from '../quality/continuity.js';
import { runVoiceReport } from '../quality/voice.js';
import { runReader } from '../quality/reader.js';
import { estimate } from './estimate.js';
import { Ideation } from './ideation.js';
import { Interviews } from './interview.js';
import { LifeBook } from './lifebook.js';
import { Research, type ResearchNet } from './research.js';
import { critiquePlan, critiqueAlternatives, predictability } from './critics.js';
import { runStyleCheck } from '../style-report.js';
import type { StructureAlternative } from '../agents/contracts.js';
import { storyChronology } from '../chronology.js';
import type { StateSnapshot } from '../schemas/index.js';
import { uniq } from '../util.js';

/** One object the CLI and server hold: the store, the agents, and every pipeline. */
export class Engine {
  readonly pipeline: Pipeline;
  readonly ideation: Ideation;
  readonly interviews: Interviews;
  readonly life: LifeBook;
  readonly research: Research;
  constructor(
    readonly store: GraphStore,
    readonly agents: AgentSuite,
    opts: { net?: ResearchNet } = {},
  ) {
    this.pipeline = new Pipeline(store, agents);
    this.ideation = new Ideation(store, agents);
    this.interviews = new Interviews(store, agents);
    this.life = new LifeBook(store, agents);
    this.research = new Research(store, agents, opts.net);
  }

  critique() {
    return critiquePlan(this.store, this.agents);
  }

  critiqueAlternatives(alts: StructureAlternative[]) {
    return critiqueAlternatives(this.store, this.agents, alts);
  }

  predictability(scene: string) {
    return predictability(this.store, this.agents, scene);
  }

  styleCheck() {
    return runStyleCheck(this.store);
  }

  /**
   * Edit a character's state at the end of a scene. Knowledge carries forward, so a fact
   * removed (or added) here is removed from (or added to) later snapshots until a scene
   * that establishes a different state. Returns the change, ready for a ripple.
   */
  editState(character: string, scene: string, next: StateSnapshot): Change {
    const ch = this.store.project.characters.get(character);
    if (!ch) throw new Error(`unknown character "${character}"`);
    const before = ch.state[scene] ? structuredClone(ch.state[scene]) : null;
    const removed = (before?.knows ?? []).filter((f) => !next.knows.includes(f));
    const added = next.knows.filter((f) => !(before?.knows ?? []).includes(f));
    const state = { ...structuredClone(ch.state), [scene]: { ...next, author_set:true as const } };
    const order = storyChronology(this.store.project);
    const open = { removed: new Set(removed), added: new Set(added) };
    let prior = before;
    for (const sid of order.slice(order.indexOf(scene) + 1)) {
      const entry = this.store.project.scenes.get(sid);
      const original = ch.state[sid];
      if (!original || (!entry?.facts && !original.author_set)) continue;
      const learned = entry?.facts?.facts.filter(f => f.subject === character && f.predicate === 'knows') ?? [];
      for (const f of open.removed) if (learned.some(x => x.object === f) ||
        (original.knows.includes(f) && !prior?.knows.includes(f))) open.removed.delete(f);
      for (const f of open.added) if (prior?.knows.includes(f) && !original.knows.includes(f)) open.added.delete(f);
      prior = original;
      state[sid] = { ...original, knows: uniq([...original.knows.filter((f) => !open.removed.has(f)), ...open.added]) };
    }
    this.store.saveCharacterState(character, state);
    return { kind: 'state', character, scene, before, after: next };
  }

  impact(change: Change) {
    return analyseImpact(this.store.project, change, this.store.index);
  }

  startRipple(change: Change, opts?: { hopLimit?: number; roundCap?: number }) {
    return Ripple.start(this.store, this.agents, change, opts);
  }

  ripple(id?: string) {
    return id ? Ripple.load(this.store, this.agents, id) : Ripple.current(this.store, this.agents);
  }

  continuity(opts?: Parameters<typeof runContinuity>[2]) {
    return runContinuity(this.store, this.agents, opts);
  }

  voice() {
    return runVoiceReport(this.store);
  }

  reader(opts?: Parameters<typeof runReader>[2]) {
    return runReader(this.store, this.agents, opts);
  }

  estimate() {
    return estimate(this.store.project);
  }
}
