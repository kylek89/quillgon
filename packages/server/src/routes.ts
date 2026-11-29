import type { Engine } from '@quillgon/core';
import type { NovelServer } from './index.js';

export type Handler = (ctx: Ctx) => Promise<unknown> | unknown;
interface Ctx {
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  engine: Engine;
  server: NovelServer;
}

export type RegisterRoute = (method: string, path: string, handler: Handler, open?: boolean) => void;

/** A non-JSON response body (a recording). */
export class Binary {
  constructor(public type: string, public data: Buffer) {}
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}

/** Only these fields of a request body, and only when they were sent. */
export function pick<K extends string>(body: Record<string, unknown>, keys: K[]): Partial<Record<K, never>> {
  return Object.fromEntries(keys.filter((k) => body[k] !== undefined).map((k) => [k, body[k]])) as Partial<Record<K, never>>;
}
