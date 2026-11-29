import { sceneNarration } from './project.js';
import { approvedEdition, readApprovedRevision } from './edition.js';
import { enteringCharacterTraits } from './character-profiles.js';
import { storyChronology } from './chronology.js';
import { sceneOrder, type Project } from './project.js';
import { StoryStartPolicy, StoryStartReceipt } from './story-start-fields.js';

export function storyStart(p: Project, id: string) {
  const card = p.scenes.get(id)?.card;
  if (!card) throw new Error('Choose a scene in this book.');
  const policy = card.start_policy ?? p.book.start_policy ?? StoryStartPolicy.parse({ mode: 'previous' });
  const reading = sceneOrder(p), story = storyChronology(p);
  const position = reading.indexOf(id), storyPosition = story.indexOf(id);
  if (position < 0 || storyPosition < 0) throw new Error('Place the scene in the manuscript first.');
  const readBefore = new Set(reading.slice(0,position));
  const edition = approvedEdition(p.dir);
  const earlier = story.slice(0,storyPosition).filter(s => readBefore.has(s) && !!edition.accepted[s]);
  const eligible = earlier.filter(s => sceneNarration(p.book,card).pov_mode === 'third-omniscient' ||
    readApprovedRevision(p.dir,edition.accepted[s].revision).card.pov === card.pov);
  const selected = policy.mode === 'opening' ? null : policy.mode === 'named' ? policy.entering : eligible.at(-1);
  if (selected && !eligible.includes(selected)) throw new Error('Choose an earlier approved scene available to this viewpoint in both manuscript and story time.');
  const scope = card.start_policy ? 'scene' : p.book.start_policy ? 'book' : 'automatic';
  const order = scope === 'automatic' ? story : [...(selected ? earlier.slice(0,earlier.indexOf(selected)+1) : []),id];
  const from = selected ? { scene: selected, title: edition.accepted[selected].title, revision: edition.accepted[selected].revision } : null;
  const enteringCast = policy.useCharacters ? [...new Set([card.pov,...card.characters])].flatMap(person => {
    const c = p.characters.get(person);
    return c ? [{ id: person,name: c.bio.name,traits: enteringCharacterTraits(p,person,id,order) }] : [];
  }) : [];
  return { eligible,order,receipt: StoryStartReceipt.parse({ policy,scope,from,enteringCast,position: position+1,storyPosition: storyPosition+1,pov: card.pov }) };
}
