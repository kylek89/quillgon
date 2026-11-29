// The parent kills this fixture server after the second passage is on disk but before extraction.
import { NovelServer } from '../../src/index.js';
const [dir, target] = process.argv.slice(2);
const server = new NovelServer({ token: 'fixture-token' }), engine = server.open(dir);
const extract = engine.agents.extract.bind(engine.agents);
engine.agents.extract = async input => {
  if (input.card.id === target) {
    process.send?.({ stage: 'draft-saved' });
    await new Promise<void>(() => {});
  }
  return extract(input);
};
process.send?.({ port: await server.listen(0) });
