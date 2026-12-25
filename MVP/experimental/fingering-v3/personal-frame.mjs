import {authorHand, white} from '../fingering-v2/model.mjs';
import {keys} from '../fingering-v21/profile.mjs';

// Parncutt et al. (1997), Table 1, p. 346. Signed intervals, with the
// smaller finger number first. These are reference estimates, not limits.
export const parncutt = Object.freeze({
  12: [-5,-3,1,5,8,10], 13: [-4,-2,3,7,10,12], 14: [-3,-1,5,9,12,14], 15: [-1,1,7,10,13,15],
  23: [1,1,1,2,3,5], 24: [1,1,3,4,5,7], 25: [2,2,5,6,8,10],
  34: [1,1,1,2,2,4], 35: [1,1,3,4,5,7], 45: [1,1,1,2,3,5]
});
export const fingers = [1, 2, 3, 4, 5];
export const FIELDS = ['MinPrac','MinComf','MinRel','MaxRel','MaxComf','MaxPrac'];
export const referenceProfile = {id: 'parncutt-reference', hands: {}};
export const authorControlProfile = {
  id: 'author-rh-white-control', source: 'Play12 authorHand, RH white landmarks; LH unmeasured',
  hands: {R: {pairs: Object.fromEntries(Object.entries(authorHand.measured).map(([pair, bounds]) =>
    [pair, {bounds, domain: 'white', measured: bounds.filter((value, i) =>
      i !== 0 || !['15','25'].includes(pair))}]))}}
};

export function readFrameProfile(profile = referenceProfile) {
  if (!profile || typeof profile.id !== 'string' || !profile.id.trim() ||
      !profile.hands || typeof profile.hands !== 'object' || Array.isArray(profile.hands)) {
    throw new TypeError('Hand Profile: нужны id и hands');
  }
  for (const [hand, data] of Object.entries(profile.hands)) {
    if (!['R', 'L'].includes(hand) || !data || typeof data !== 'object') throw new TypeError('Hand Profile: рука R или L');
    for (const collection of ['pairs', 'framePairs']) {
      const rows = data[collection] ?? {};
      if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw new TypeError('Hand Profile: некорректная таблица пар');
      for (const [pair, row] of Object.entries(rows)) {
        const bounds = row?.bounds;
        if (!Object.hasOwn(parncutt, pair) || (collection === 'framePairs' && !pair.includes('3')) ||
            !['white', 'all'].includes(row.domain) || !Array.isArray(bounds) || bounds.length !== FIELDS.length ||
            !bounds.every((v, i) => Number.isInteger(v) && (!i || v >= bounds[i - 1])) ||
            (row.measured !== undefined && (!Array.isArray(row.measured) || !row.measured.every(v =>
              Number.isInteger(v) && v >= bounds[0] && v <= bounds[5]))) ||
            (row.limitsConfirmed !== undefined && typeof row.limitsConfirmed !== 'boolean')) {
          throw new TypeError('Hand Profile: некорректные данные ' + hand + ' ' + collection + ' ' + pair);
        }
      }
    }
  }
  return profile;
}

function classify(hand, fingerA, keyA, fingerB, keyB, rows, anchored) {
  const pair = String(Math.min(fingerA, fingerB)) + Math.max(fingerA, fingerB);
  const span = (keyB - keyA) * (hand === 'L' ? -1 : 1) * (fingerA < fingerB ? 1 : -1);
  const row = rows[pair];
  const whitePair = white(keyA) && white(keyB);
  const individual = row && (row.domain === 'all' || whitePair);
  const bounds = individual ? row.bounds : parncutt[pair];
  const source = individual ? 'PERSONAL_PROFILE' : hand === 'L' ? 'PARNCUTT_MIRRORED' : 'PARNCUTT';
  const outside = span < bounds[0] || span > bounds[5];
  if (outside) return {zone: individual && row.limitsConfirmed && (!anchored || anchored === 'direct') ? 'red' : 'gray',
    rank: 3, source, span, pair, proposed: false, reason: 'OUTSIDE_INTERVAL_ENVELOPE'};
  const practical = span < bounds[1] || span > bounds[4];
  const measured = Boolean(individual && row.measured?.includes(span) && (!anchored || anchored === 'direct'));
  const gray = !individual && !whitePair;
  return {zone: gray ? 'gray' : practical ? 'yellow' : 'green',
    rank: gray ? 3 : practical ? 2 : 0, source, span, pair, proposed: true,
    evidence: measured ? 'MEASURED_LANDMARK' : individual ? 'PERSONAL_MODEL' : 'REFERENCE_MODEL',
    reason: gray ? 'UNMEASURED_KEY_GEOMETRY' : practical ? 'PRACTICAL_INTERVAL' : 'COMFORT_INTERVAL'};
}

export function personalFrame(hand, center, profile) {
  const pairs = profile.hands[hand]?.pairs ?? {};
  const anchored = profile.hands[hand]?.framePairs ?? {};
  const rows = Object.fromEntries(fingers.map(finger => [finger, keys.map(key => {
    if (finger === 3) return key === center
      ? {zone: white(key) ? 'green' : 'gray', rank: white(key) ? 0 : 3, proposed: true,
        source: 'NOMINAL_CENTER', evidence: 'MODEL_REFERENCE',
        reason: white(key) ? 'CENTER_AT_NOMINAL_REFERENCE' : 'UNMEASURED_KEY_GEOMETRY'}
      : {zone: 'gray', rank: 3, proposed: false, source: 'NOMINAL_CENTER', reason: 'THIRD_FINGER_OFFSET_UNCALIBRATED'};
    const pair = [finger, 3].sort().join('');
    const direct = anchored[pair] && (anchored[pair].domain === 'all' || (white(key) && white(center)));
    return classify(hand, 3, center, finger, key, direct ? anchored : pairs, direct ? 'direct' : 'virtual');
  })]));
  return {id: 'PM:' + hand + ':' + center, center, rows};
}

export const frameReach = (frame, finger, key) =>
  frame.rows[finger][key - keys[0]] ?? {zone: 'gray', rank: 3, proposed: false, reason: 'OUTSIDE_KEYBOARD'};

export function pairReach(hand, first, second, profile) {
  return classify(hand, first.finger, first.key, second.finger, second.key, profile.hands[hand]?.pairs ?? {}, false);
}
