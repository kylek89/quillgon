import path from 'node:path';
import { DictateRequest, dictate, voiceStatus } from './dictation.js';
import { type RegisterRoute, HttpError } from './routes.js';
import { synthesizeLocal } from './read-aloud.js';

export function registerDictationRoutes(r: RegisterRoute) {
  r('POST','/api/voice/read-aloud',({body}) => synthesizeLocal(body));
  // --- dictation
  r('GET', '/api/voice', ({ engine }) => voiceStatus(engine.store.project));
  r('POST', '/api/dictate', async ({ engine, body }) => {
    const parsed = DictateRequest.safeParse(body);
    if (!parsed.success) throw new HttpError(422, 'Invalid dictation request', parsed.error.issues);
    // Not a queued job: the author is waiting with the cursor in place. It writes only a
    // recording, and only for an interview session (git-ignored).
    const keep = parsed.data.session;
    if (keep && !engine.store.project.sessions.has(keep)) throw new HttpError(404, `no session "${keep}"`);
    const out = await dictate(engine.store.project, engine.agents, parsed.data);
    if (!keep || !out.raw) return out;
    const file = engine.store.saveAudio(keep, `a-${Date.now()}.wav`, Buffer.from(parsed.data.audio, 'base64'));
    return { ...out, audio: path.basename(file) };
  });
}
