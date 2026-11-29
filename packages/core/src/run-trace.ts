import { AsyncLocalStorage } from 'node:async_hooks';

export interface CallContext {
  agent: string; provider: string; model: string; request: unknown; profile?: string; task?: string; fallback?: boolean;
}
export interface CallOutcome {
  model?: string; inputTokens?: number; outputTokens?: number; cost?: number | null; error?: string;
}
interface RunTrace {
  check(): void;
  start(context: CallContext): (outcome: CallOutcome) => void;
}
const active = new AsyncLocalStorage<RunTrace>();
export const withRunTrace = <T>(trace: RunTrace, work: () => Promise<T>) => active.run(trace, work);

/** Record each actual transport attempt, including schema retries. Credentials stay inside the provider. */
export async function traceCall<T>(context: CallContext, work: () => Promise<T>, usage?: (value: T) => CallOutcome): Promise<T> {
  const trace = active.getStore();
  if (!trace) return work();
  trace.check();
  const finish = trace.start(context);
  try {
    const response = await work();
    finish(usage?.(response) ?? {});
    return response;
  } catch (e) { finish({ error: (e as Error).message }); throw e; }
}
