import {normalize} from '../fingering-v2/adapter.mjs';
import {experimentalProfile} from '../fingering-v21/profile.mjs';
import {calculateV3} from './engine.mjs';
import {globalPositionMap} from './global-position-map.mjs';

export function analyzePositionStage(editor, score, locks = {}, options = {}) {
  const {mode = 'B', handProfile = experimentalProfile, recognize = mode === 'C' || mode === 'D',
    synchronize = mode === 'D'} = options;
  if (!['A', 'B', 'C', 'D'].includes(mode)) throw new RangeError('Unknown position stage mode');
  if (mode === 'A') {
    const result = calculateV3(editor, score, locks, {...options, mode: 'experimental', handProfile});
    return {
      mode,
      attacks: result.contacts,
      hands: Object.fromEntries(Object.entries(result.diagnostics).map(([hand, diagnostic]) => [
        hand, {selectedMap: diagnostic.selectedMap, maps: diagnostic.maps.map(({id, strategy, positions}) =>
          ({id, strategy, positions})), search: diagnostic.search}
      ]))
    };
  }
  const {normalized, rejected, blocked} = normalize(editor, score, locks);
  const hands = Object.fromEntries(['R', 'L'].map(hand =>
    [hand, globalPositionMap(normalized.filter(note => note.hand === hand), hand, handProfile, {recognize, synchronize})]));
  return {
    mode, recognize, synchronize: recognize && synchronize, rejected: [...rejected], blocked: [...blocked],
    attacks: normalized.map(({id, ids, hand, key, start, end}) =>
      ({id, ids, hand, key, start: String(start), end: String(end)})),
    hands
  };
}
