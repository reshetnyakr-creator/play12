import {normalize} from '../fingering-v2/adapter.mjs';
import {experimentalProfile} from '../fingering-v21/profile.mjs';
import {buildMaps, publicMap} from './maps.mjs';
import {globalPositionMap} from './global-position-map.mjs';

export function analyzePositionStage(editor, score, locks = {}, options = {}) {
  const {mode = 'B', handProfile = experimentalProfile, recognize = mode === 'C' || mode === 'D',
    synchronize = mode === 'D'} = options;
  if (!['A', 'B', 'C', 'D'].includes(mode)) throw new RangeError('Unknown position stage mode');
  const {normalized, rejected, blocked} = normalize(editor, score, locks);
  const attacks = normalized.map(({id, ids, hand, key, start, end}) =>
    ({id, ids, hand, key, start: String(start), end: String(end)}));
  if (mode === 'A') return {
    mode, attacks, selectedMapStatus: 'REQUIRES_LEGACY_FINGERING_SEARCH',
    hands: Object.fromEntries(['R', 'L'].map(hand => {
      const result = buildMaps(normalized.filter(note => note.hand === hand), handProfile);
      return [hand, {selectedMap: null, maps: result.maps.map(publicMap).map(({id, strategy, positions}) =>
        ({id, strategy, positions}))}];
    }))
  };
  const hands = Object.fromEntries(['R', 'L'].map(hand =>
    [hand, globalPositionMap(normalized.filter(note => note.hand === hand), hand, handProfile, {recognize, synchronize})]));
  return {
    mode, recognize, synchronize: recognize && synchronize, rejected: [...rejected], blocked: [...blocked],
    attacks, hands
  };
}
