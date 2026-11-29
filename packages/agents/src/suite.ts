import fs from 'node:fs';
import path from 'node:path';
import { limitedSceneIntent, DEFAULT_AGENT_TIERS, type AgentSuite, type Book, type Intent, type WebAnswer } from '@quillgon/core';
import type { ModelAdapter } from './adapter/structured.js';
import * as A from './agents/index.js';
import { builtinPrompt, intentBlock, loadPrompt, type AgentDef } from './agents/define.js';

function restricted(limits?: { context_sources?: unknown; starting_facts?: string }) {
  return limits?.context_sources !== undefined || limits?.starting_facts !== undefined;
}

export interface SuiteContext {
  projectDir?: string;
  book: () => Book;
  intent: () => Intent;
}

/** The real agent suite: every call goes through the model adapter with validated output. */
export class ModelSuite implements AgentSuite {
  constructor(
    private adapter: ModelAdapter,
    private ctx: SuiteContext,
  ) {}

  private system(def: AgentDef<unknown, unknown>, limited: boolean): string {
    const book = this.ctx.book();
    const parts = [
      builtinPrompt(book.kind === 'novel' ? 'shared' : book.kind === 'guide' ? 'shared-guide' : 'shared-life'),
      intentBlock(limited ? limitedSceneIntent(this.ctx.intent()) : this.ctx.intent(), book),
      loadPrompt(def.name, this.ctx.projectDir),
    ];
    if (def.name === 'muse') parts.push('The current author controls take precedence over general novelty guidance. Familiar tropes are welcome by default. Follow Keep, Twist, Avoid and any attached notes. Preserve the author’s preferred elements when adding a twist.');
    return parts.join('\n\n---\n\n');
  }

  private async run<I, O>(def: AgentDef<I, O>, input: I, scene?: string, limited = false): Promise<O> {
    const parsed = def.input.parse(input);
    const tier = this.ctx.book().agents[def.name] ?? DEFAULT_AGENT_TIERS[def.name];
    return this.adapter.complete({
      agent: `${def.name}.${def.task}`,
      tier,
      system: this.system(def as AgentDef<unknown, unknown>, limited),
      messages: [{ role: 'user', content: def.render(parsed) }],
      schema: def.output,
      schemaName: `${def.name}.${def.task}`,
      maxTokens: def.maxTokens,
      scene,
    });
  }

  /** Research: the researcher's own prompt and the book, without the writing rules; may search the web. */
  private async runWeb<I, O>(def: AgentDef<I, O>, input: I, maxSearches: number): Promise<WebAnswer<O>> {
    const parsed = def.input.parse(input);
    const tier = this.ctx.book().agents[def.name] ?? DEFAULT_AGENT_TIERS[def.name];
    const r = await this.adapter.completeWeb({
      agent: `${def.name}.${def.task}`,
      tier,
      system: [intentBlock(this.ctx.intent(), this.ctx.book()), loadPrompt(def.name, this.ctx.projectDir)].join('\n\n---\n\n'),
      messages: [{ role: 'user', content: def.render(parsed) }],
      schema: def.output,
      schemaName: `${def.name}.${def.task}`,
      maxTokens: def.maxTokens,
      ...(maxSearches > 0 ? { web: { maxSearches } } : {}),
    });
    return { output: r.data, sources: r.sources, searches: r.searches };
  }

  private humaniserSkill(): string {
    if (!this.ctx.projectDir) return '';
    const f = path.join(this.ctx.projectDir, 'style', 'humaniser.md');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  }

  interview: AgentSuite['interview'] = (i) => this.run(A.interviewer, i);
  direct: AgentSuite['direct'] = (i) => this.run(A.director,i,i.target?.scene, i.limited_sources);
  plotPoints: AgentSuite['plotPoints'] = (i) => this.run(A.plannerPlotPoints, i);
  structures: AgentSuite['structures'] = (i) => this.run(A.plannerStructures, i);
  cards: AgentSuite['cards'] = (i) => this.run(A.plannerCards, i);
  encounters: AgentSuite['encounters'] = (i) => this.run(A.plannerEncounters, i);
  write: AgentSuite['write'] = (i) => this.run(A.writer, i, i.card.id, !!(i.context_sources || i.card.start_policy || this.ctx.book().start_policy));
  voice: AgentSuite['voice'] = (i) => this.run(A.voice, i, i.scene);
  reviseLines: AgentSuite['reviseLines'] = (i) => this.run(A.reviseLines, i, undefined, restricted(i.limits));
  humanise: AgentSuite['humanise'] = (i) => this.run(A.humaniser, { ...i, skill: i.skill || this.humaniserSkill() }, undefined, restricted(i.limits));
  extract: AgentSuite['extract'] = (i) => this.run(A.extractor, i, i.card.id, restricted(i));
  reviseCard: AgentSuite['reviseCard'] = (i) => this.run(A.reviseCard, i, i.card.id, restricted(i.limits));
  reviseProse: AgentSuite['reviseProse'] = (i) => this.run(A.reviseProse, i, i.new_card.id, restricted(i));
  read: AgentSuite['read'] = (i) => this.run(A.reader, i, i.scene);
  continuity: AgentSuite['continuity'] = (i) => this.run(A.continuity, i, i.b.id);
  judge: AgentSuite['judge'] = (i) => this.run(A.judge, i);
  critique: AgentSuite['critique'] = (i) => this.run(A.critic, i);
  sampleTurns: AgentSuite['sampleTurns'] = (i) => this.run(A.sampler, i);
  diverge: AgentSuite['diverge'] = (i) => this.run(A.museDiverge, i);
  expand: AgentSuite['expand'] = (i) => this.run(A.museExpand, i);
  talk: AgentSuite['talk'] = (i) => this.run(A.museTalk, i);
  scribe: AgentSuite['scribe'] = (i) => this.run(A.scribe, i);
  ghostPlan: AgentSuite['ghostPlan'] = (i) => this.run(A.ghostPlan, i);
  ghostTurn: AgentSuite['ghostTurn'] = (i) => this.run(A.ghostTurn, i);
  ghostWrap: AgentSuite['ghostWrap'] = (i) => this.run(A.ghostWrap, i);
  ghostShape: AgentSuite['ghostShape'] = (i) => this.run(A.ghostShape, i);
  ghostDraft: AgentSuite['ghostDraft'] = (i) => this.run(A.ghostDraft, i);
  ghostRevise: AgentSuite['ghostRevise'] = (i) => this.run(A.ghostRevise, i);
  interviewee: AgentSuite['interviewee'] = (i) => this.run(A.interviewee, i);
  researchPlan: AgentSuite['researchPlan'] = async (i) => (await this.runWeb(A.researchPlan, i, 0)).output;
  researchSearch: AgentSuite['researchSearch'] = (i) => this.runWeb(A.researchSearch, i, i.max_searches ?? 4);
  researchComps: AgentSuite['researchComps'] = (i) => this.runWeb(A.researchComps, i, i.max_searches ?? 4);
  researchMaterial: AgentSuite['researchMaterial'] = async (i) => (await this.runWeb(A.researchMaterial, i, 0)).output;
}
