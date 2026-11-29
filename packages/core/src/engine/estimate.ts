import { DEFAULT_AGENT_TIERS, DEFAULT_MODELS, routedModel, taskRouteFor, type AgentName, type ModelTier } from '../schemas/index.js';
import type { Project } from '../project.js';
import { sceneOrder } from '../project.js';
import type { GraphStore } from '../store.js';
import { writerContext } from '../context.js';
import { BUDGET } from '../scope.js';
import { effectiveModels, ProviderProfiles, type PublicProfile } from '../provider-profiles.js';

const TOKENS_PER_WORD = 1.35;

export interface EstimateLine {
  unpriced?: boolean;
  stage: string;
  agent: AgentName;
  model: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

export interface Estimate {
  lines: EstimateLine[];
  total_usd: number;
  scenes_to_write: number;
  words_to_write: number;
}

/**
 * Price a full first draft from the structure, before writing starts. Rough by design:
 * per-scene context size and output length from the target word count, priced per agent tier.
 */
export function estimate(p: Project): Estimate {
  const settings = effectiveModels(p.book);
  const tierOf = (a: AgentName): ModelTier => settings.agents[a] ?? DEFAULT_AGENT_TIERS[a];
  const cfg = (a: AgentName) => ({ ...DEFAULT_MODELS[tierOf(a)], ...(settings.models[tierOf(a)] ?? {}) });
  const live = process.env.QUILLGON_OFFLINE !== '1';
  let profiles: PublicProfile[] = [];
  if (live && (Object.keys(settings.provider_routes ?? {}).length || Object.values(settings.tier_routes ?? {}).some(Boolean))) {
    const device = new ProviderProfiles();
    try { profiles = device.list(); } finally { device.close(); }
  }
  const line = (stage: string, agent: AgentName, task: string, calls: number, inTok: number, outTok: number): EstimateLine => {
    const route = live ? taskRouteFor(settings, task, tierOf(agent)) : undefined;
    const profile = route && profiles.find(entry => entry.id === route.primary);
    const c = profile ? routedModel(profile, route?.model) : cfg(agent);
    const unpriced = !!route && (!profile || (c.provider !== 'codex' && (c.price_in == null || c.price_out == null)));
    if (route && !profile) return { stage, agent, model: 'Connection unavailable', calls, input_tokens: calls * inTok, output_tokens: calls * outTok, cost_usd: 0, unpriced };
    const cost = c.provider === 'codex' ? 0 : (calls * (inTok * (c.price_in ?? 0) + outTok * (c.price_out ?? 0))) / 1e6;
    return { stage, agent, model: c.model || (c.provider === 'codex' ? 'Codex account default' : 'Unspecified model'), calls, input_tokens: calls * inTok, output_tokens: calls * outTok, cost_usd: Math.round(cost * 100) / 100, ...(unpriced ? { unpriced } : {}) };
  };
  const order = sceneOrder(p);
  const chapters = p.structure.acts.flatMap((a) => a.chapters);
  const planned = chapters.reduce((n, c) => n + (c.scenes.length || c.planned_scenes || 0), 0) || Math.max(1, Math.round(p.book.target_words / 1500));
  const wordsPerScene = p.book.target_words / planned;
  const sceneOut = Math.round(wordsPerScene * TOKENS_PER_WORD);
  const unwritten = order.filter((s) => !p.scenes.get(s)!.prose).length + chapters.filter((c) => !c.scenes.length).reduce((n, c) => n + (c.planned_scenes || 2), 0);
  const lines: EstimateLine[] = [];
  const chaptersWithoutCards = chapters.filter((c) => !c.scenes.length).length;
  if (!chapters.length) {
    lines.push(line('plot points', 'planner', 'plotPoints', 1, 4000, 3000));
    lines.push(line('structure (3 alternatives)', 'planner', 'structures', 1, 8000, 16000));
  }
  if (chaptersWithoutCards || !chapters.length) {
    const n = chaptersWithoutCards || Math.max(1, Math.round(planned / 3));
    lines.push(line('scene cards (2 alternatives per chapter)', 'planner', 'cards', n, 12000, 6000));
  }
  if (unwritten) {
    // Measure the writer's real context on scenes that have cards; fall back to a formula.
    const sample = order.filter((s) => !p.scenes.get(s)!.prose).slice(0, 5);
    const measured = sample.map((s) => Math.round(JSON.stringify(writerContext(p, s, null)).length / 4) + 1500); // + prompts
    const ctx = measured.length ? Math.round(measured.reduce((a, b) => a + b, 0) / measured.length) + sceneOut : 6000 + sceneOut * 2 + 3000;
    const factsCtx = Math.min(p.factGlossary.facts.length, BUDGET.facts) * 25;
    lines.push(line('prose', 'writer', 'write', unwritten, ctx, sceneOut));
    lines.push(line('voice check', 'voice', 'voice', unwritten, 2500, 600));
    // Span-level line edits: the scene in, a list of edits out (not the scene rewritten).
    lines.push(line('line edit', 'humaniser', 'humanise', unwritten, sceneOut + 2000, 800));
    lines.push(line('extraction', 'extractor', 'extract', unwritten, sceneOut + 3500 + factsCtx, 1500));
  }
  // The reader sees one scene plus a fixed window of its log, so this is linear in scenes.
  lines.push(line('reader run', 'reader', 'read', unwritten || order.length, sceneOut + 400 * BUDGET.readerWindow + 1500, 500));
  const total = lines.reduce((n, l) => n + l.cost_usd, 0);
  return { lines, total_usd: Math.round(total * 100) / 100, scenes_to_write: unwritten, words_to_write: Math.round(unwritten * wordsPerScene) };
}

export interface CostSummary {
  unpriced_calls?: number;
  total_usd: number;
  calls: number;
  by_agent: Record<string, { calls: number; cost_usd: number; input_tokens: number; output_tokens: number }>;
}

export function costSummary(store: GraphStore): CostSummary {
  const text = store.readReport('costs.jsonl') ?? '';
  const out: CostSummary = { total_usd: 0, calls: 0, by_agent: {} };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as { agent: string; cost_usd: number; unpriced?: boolean; input_tokens: number; output_tokens: number };
    if (r.unpriced) out.unpriced_calls = (out.unpriced_calls ?? 0) + 1;
    out.total_usd += r.cost_usd;
    out.calls++;
    const a = (out.by_agent[r.agent] ??= { calls: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 });
    a.calls++;
    a.cost_usd += r.cost_usd;
    a.input_tokens += r.input_tokens;
    a.output_tokens += r.output_tokens;
  }
  out.total_usd = Math.round(out.total_usd * 10000) / 10000;
  return out;
}
