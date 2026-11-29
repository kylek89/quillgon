import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { effectiveModels, traceCall, type AgentSuite, type Book, type GraphStore } from '@quillgon/core';
import { ModelAdapter } from './adapter/structured.js';
import { AnthropicBackend } from './adapter/anthropic.js';
import { OpenAICompatibleBackend } from './adapter/openai.js';
import { OpenAIBackend } from './adapter/responses.js';
import { CodexBackend } from './adapter/codex.js';
import { RecordReplayBackend } from './adapter/record.js';
import type { Backend, UsageRecord } from './adapter/types.js';
import { ModelSuite } from './suite.js';
import { OfflineSuite, routingTasks } from './offline.js';
export { routingTasks };
import { onTaskRoute } from './adapter/route.js';

const taskNames = new Set<string>(routingTasks);

export interface CreateOptions {
  /** Evaluation commands specify their own model set for reproducible comparisons. */
  useDeviceModels?: boolean;
  /** Record every model response to this directory (for building test fixtures). */
  record?: string;
  /** Answer only from recordings in this directory. */
  replay?: string;
  onUsage?: (u: UsageRecord) => void;
}

export function suiteMode(store: GraphStore): 'offline' | 'live' {
  if (process.env.QUILLGON_OFFLINE === '1') return 'offline';
  const settings = effectiveModels(store.book);
  if (Object.keys(settings.provider_routes ?? {}).length) return 'live';
  return settings.models.frontier?.provider === 'offline' ? 'offline' : 'live';
}

/**
 * Build the agent suite for a project from book.yaml. Model tiers map to concrete models
 * there, so swapping providers is config. Every call's cost goes to reports/costs.jsonl.
 */
export function createSuite(store: GraphStore, opts: CreateOptions = {}): AgentSuite {
  const wrap = (b: Backend): Backend => {
    if (opts.replay) return new RecordReplayBackend(path.resolve(opts.replay), 'replay');
    if (opts.record) return new RecordReplayBackend(path.resolve(opts.record), 'record', b);
    return b;
  };
  const backends: Record<string, Backend> = {
    openai: wrap(new OpenAIBackend()),
    codex: wrap(new CodexBackend()),
    anthropic: wrap(new AnthropicBackend()),
    'openai-compatible': wrap(new OpenAICompatibleBackend()),
  };
  const callBook = new AsyncLocalStorage<Book>();
  const book = () => callBook.getStore() ?? store.book;
  const adapter = new ModelAdapter(backends, book, (u) => {
    store.appendReport('costs.jsonl', JSON.stringify(u));
    opts.onUsage?.(u);
  });
  const live = new ModelSuite(adapter, { projectDir: store.dir, book, intent: () => store.project.intent });
  return new Proxy(new OfflineSuite(), {
    get(suite, key, receiver) {
      const member = Reflect.get(suite, key, receiver);
      if (typeof key !== 'string' || typeof member !== 'function' || !taskNames.has(key)) return member;
      return (...args: unknown[]) => {
        const settings = opts.useDeviceModels === false ? store.book : effectiveModels(store.book);
        const route = settings.provider_routes?.[key] ?? settings.provider_routes?.default;
        const offline = process.env.QUILLGON_OFFLINE === '1' || (!route && settings.models.frontier?.provider === 'offline');
        if (!opts.replay && offline) return traceCall({ agent: key, provider: 'offline', model: 'offline', task: key, request: args[0] },
          () => member.apply(suite, args));
        const call = () => Reflect.get(live, key).apply(live, args);
        return callBook.run({ ...store.book, ...settings }, () => route && !opts.replay ? onTaskRoute(key, route, call) : call());
      };
    },
  });
}
