import { GuideSettings, Engine } from '@quillgon/core';
import { publicationForm, savePublicationSettings } from './publication.js';
import { type RegisterRoute, Binary, HttpError, pick } from './routes.js';

export function registerInterviewsRoutes(r: RegisterRoute) {
  // --- interviews (life stories)
  const iv = (e: Engine) => e.interviews;
  r('GET', '/api/sessions/:id', ({ engine, params }) => iv(engine).session(params.id));
  r('POST', '/api/sessions/start', ({ engine, body, server }) =>
    server.job('interview', () => iv(engine).start({ minutes: Number(body.minutes) || undefined, speaker: typeof body.speaker === 'string' ? body.speaker : undefined })),
  );
  r('POST', '/api/sessions/:id/answer', ({ engine, params, body, server }) =>
    server.job('interview', () =>
      iv(engine).answer(params.id, {
        text: String(body.text ?? ''),
        raw: typeof body.raw === 'string' ? body.raw : null,
        audio: Array.isArray(body.audio) ? body.audio.filter((a: unknown) => typeof a === 'string' && /^[a-z0-9-]+\.wav$/.test(a)) : [],
        seconds: Number(body.seconds) || 0,
        signal: ['dont-remember', 'move-on', 'off-record', 'hard'].includes(body.signal) ? body.signal : null,
      }),
    ),
  );
  r('POST', '/api/sessions/:id/undo', ({ engine, params, body }) => iv(engine).undo(params.id, Number(body.turn)));
  r('POST', '/api/sessions/:id/end', ({ engine, params, server }) => server.job('interview', () => iv(engine).end(params.id)));
  r('GET', '/api/sessions/:id/audio/:file', ({ engine, params }) => {
    const data = engine.store.readAudio(params.id, params.file);
    if (!data) throw new HttpError(404, 'recording not found');
    return new Binary('audio/wav', data);
  });
  // --- a life story's chapters
  const lb = (e: Engine) => e.life;
  const chapterView = (e: Engine) =>
    lb(e).chapters().map((c) => ({
      ...c,
      stage: lb(e).stageOf(c.id),
      stories: lb(e).storiesOf(c.id).map((st) => st.id),
      open_notes: lb(e).openNotes(c.id).length,
      words: c.scenes.reduce((n, sid) => n + (e.store.project.scenes.get(sid)?.prose?.meta.word_count ?? 0), 0),
    }));
  r('GET', '/api/life/chapters', ({ engine }) => ({ chapters: chapterView(engine), proposal: lb(engine).proposals.get('shape') }));
  r('POST', '/api/life/shape/propose', ({ engine, body, server }) => server.job('shape', () => lb(engine).proposeShape(body.shape || undefined)));
  r('POST', '/api/life/shape/accept', async ({ engine }) => (await lb(engine).acceptShape(), { chapters: chapterView(engine) }));
  r('POST', '/api/life/shape/discard', ({ engine }) => (lb(engine).proposals.delete('shape'), { ok: true }));
  r('POST', '/api/life/stories/:id/assign', async ({ engine, params, body }) => {
    lb(engine).assignStory(params.id, body.chapter || null);
    await engine.store.commit(`Move story ${params.id}`);
    return { chapters: chapterView(engine) };
  });
  r('POST', '/api/life/chapters/:id/draft', ({ engine, params, server }) => server.job('draft', (progress) => lb(engine).draftChapter(params.id, progress)));
  r('POST', '/api/life/chapters/:id/approve', async ({ engine, params }) => (await lb(engine).approve(params.id), { chapters: chapterView(engine) }));
  r('POST', '/api/life/chapters/:id/reopen', async ({ engine, params }) => (await lb(engine).reopen(params.id), { chapters: chapterView(engine) }));
  r('POST', '/api/life/chapters/:id/revise', ({ engine, params, body, server }) => server.job('revise', (progress) => lb(engine).revise(params.id, String(body.feedback ?? ''), progress)));
  r('GET', '/api/life/chapters/:id/revision', ({ engine, params }) => lb(engine).revision(params.id));
  r('POST', '/api/life/chapters/:id/revision/decide', ({ engine, params, body }) =>
    lb(engine).decide(params.id, {
      item: typeof body.item === 'string' ? body.item : undefined,
      decision: ['accepted', 'rejected', 'proposed'].includes(body.decision) ? body.decision : undefined,
      overrule: Number.isInteger(body.overrule) ? body.overrule : undefined,
      keep: typeof body.keep === 'boolean' ? body.keep : undefined,
    }),
  );
  r('POST', '/api/life/chapters/:id/revision/apply', ({ engine, params, server }) => server.job('revise', () => lb(engine).applyRevision(params.id)));
  r('POST', '/api/life/chapters/:id/revision/discard', ({ engine, params }) => (lb(engine).discardRevision(params.id), { ok: true }));
  r('POST', '/api/scenes/:id/notes/:note', async ({ engine, params, body }) => {
    const note = lb(engine).answerNote(params.id, params.note, { answer: typeof body.answer === 'string' ? body.answer : undefined, status: body.status });
    await engine.store.commit(`Answer a note on ${params.id}`);
    return note;
  });
  r('PUT', '/api/guide/settings', async ({ engine, body }) => {
    const guide = { ...engine.store.project.book.guide, ...GuideSettings.partial().parse(pick(body.guide ?? {}, ['preset', 'reader', 'promise', 'method', 'jurisdiction', 'as_of', 'shape'])) };
    engine.store.updateBook({ guide });
    await engine.store.commit('Edit guide settings');
    return engine.store.project.book.guide;
  });
  r('PUT', '/api/life/settings', async ({ engine, body }) => {
    const life = engine.store.project.book.life;
    engine.store.updateBook({ life: { ...life, ...body.life, narrator: life.narrator } });
    await engine.store.commit('Edit life-story settings');
    return engine.store.project.book.life;
  });

  r('GET', '/api/life/share', ({ engine }) => ({ ...lb(engine).shareReview(), saved_note: engine.store.readReport('authors-note.md') }));
  r('PUT', '/api/life/authors-note', async ({ engine, body }) => {
    const front = String(body.text ?? '').trim();
    const form = publicationForm(engine.store);
    await savePublicationSettings(engine.store, { ...form, metadata: { ...form.metadata, front } });
    engine.store.writeReport('authors-note.md', front + '\n');
    await engine.store.commit("Author's note");
    return { ok: true };
  });
  r('POST', '/api/timeline/events', async ({ engine, body }) => {
    const ev = lb(engine).addEvent(body.event);
    await engine.store.commit(`Timeline: ${ev.description}`);
    return ev;
  });
  r('PUT', '/api/timeline/events/:id', async ({ engine, params, body }) => {
    const out = lb(engine).updateEvent(params.id, body.event ?? {});
    await engine.store.commit(`Timeline: edit ${params.id}`);
    return out;
  });
  r('DELETE', '/api/timeline/events/:id', async ({ engine, params }) => (lb(engine).deleteEvent(params.id), await engine.store.commit(`Timeline: remove ${params.id}`), { ok: true }));
}
