import { GraphStore } from '../../src/store.js';
import { decideEdit } from '../../src/edit-review.js';
const [dir, proposal, group] = process.argv.slice(2);
const store = GraphStore.open(dir,{ noIndex: true });
await decideEdit(store,proposal,group,{ state: 'accepted', reason: 'Apply together.' }, count => {
  if (count === 3) process.kill(process.pid,'SIGKILL');
});
throw new Error('The fixture did not reach a partial write.');
