import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {analyzeHand} from './personal-position-map.mjs';
import {authorControlProfile, frameReach, personalFrame, readFrameProfile, referenceProfile} from './personal-frame.mjs';

const Q = number => new editor.Q(number);
const note = (id, key, time, duration = 1, lock) =>
  ({id: String(id), ids: [String(id)], key, start: Q(time), end: Q(time + duration), lock, hand: 'R'});
const run = (contacts, profile = referenceProfile, heat = true, hand = 'R') =>
  analyzeHand(contacts.map(n => ({...n, hand})), new Map(), hand, readFrameProfile(profile), heat);
const compact = bounds => ({bounds, domain: 'all', limitsConfirmed: true, measured: [bounds[2]]});

test('frame follows individual limits, with correctly mirrored reference geometry', () => {
  const personal = {id: 'synthetic', hands: {R: {
    framePairs: {23: compact([1,1,1,1,1,2])}
  }}};
  const frame = personalFrame('R', 64, readFrameProfile(personal));
  assert.equal(frameReach(frame, 2, 63).evidence, 'MEASURED_LANDMARK');
  assert.equal(frameReach(frame, 2, 62).zone, 'yellow');
  assert.equal(frameReach(frame, 2, 61).zone, 'red');
  assert.equal(frameReach(frame, 3, 62).zone, 'gray');
  const rh = personalFrame('R', 64, referenceProfile);
  const lh = personalFrame('L', 64, referenceProfile);
  assert.equal(frameReach(rh, 2, 62).zone, 'green');
  assert.equal(frameReach(lh, 2, 65).zone, 'green');
  assert.equal(frameReach(lh, 4, 63).zone, 'gray');
  assert.equal(frameReach(rh, 2, 57).zone, 'gray');
  assert.equal(frameReach(rh, 2, 57).proposed, false);
  assert.throws(() => readFrameProfile({id: 'bad', hands: {R: {
    pairs: {23: compact([2,1,1,1,1,2])}
  }}}), /некорректные данные/);
});

test('returns reuse a Position ID and keep attacks and fixed centers for both hands', () => {
  const attacks = [60, 60, 90, 90, 60, 60].map((key, i) => note(i, key, i));
  for (const hand of ['R', 'L']) {
    const data = run(attacks, referenceProfile, true, hand);
    assert.deepEqual(data.segments.map(s => s.return), [false, false, true]);
    assert.equal(data.segments[0].positionId, data.segments[2].positionId);
    for (const row of data.layers) assert.equal(data.frames[row.positionId].center, row.center);
    assert.deepEqual(data.segments.flatMap(s => s.attackIds), attacks.map(n => n.id));
    assert(!JSON.stringify(data).includes('"binding"'));
  }
});

test('held contact must remain available, with explicit gap if no compatible witness exists', () => {
  const profile = {id: 'synthetic', hands: {R: {pairs: {23: compact([1,1,1,2,2,3])}}}};
  const notes = [note('held', 60, 0, 3, 2), note('high', 67, 1, 1, 3),
    note('after', 62, 2, 1, 3), note('release', 62, 4, 1, 3)];
  const data = run(notes, profile);
  assert.deepEqual(data.layers[1].heldIds, ['held']);
  assert.equal(data.layers[1].reason, 'NO_COMPATIBLE_CONTACT_WITNESS');
  assert.equal(data.layers[2].continuity, 'UNKNOWN_AFTER_GAP');
  assert.equal(data.layers[3].continuity, 'NO_SHARED_CONTACT');
  assert.equal(data.contacts.length, notes.length);
});

test('temporary adaptation preserves the center without requiring a transfer', () => {
  const notes = [note('center', 64, 0, 3, 3), note('adapt', 59, 1, 1, 2), note('stay', 62, 2, 1, 2)];
  const data = run(notes);
  assert.equal(data.layers[1].status, 'ADAPTATION_MODEL');
  assert.equal(data.layers[1].reason, 'ADAPT_IN_FIXED_FRAME');
  assert.equal(data.layers[1].center, 64);
  assert.equal(data.layers[1].transfer, null);
  assert.equal(data.layers[2].status, 'COMFORT_MODEL');
});

test('profile and activity can change placement independently', () => {
  const notes = [60, 60, 67, 67, 67].map((key, i) => note(i, key, i));
  const map = run(notes);
  const noHeat = run(notes, referenceProfile, false);
  const control = run(notes, authorControlProfile);
  const path = result => result.layers.map(n => n.center);
  assert.notDeepEqual(path(map), path(noHeat));
  assert.notDeepEqual(path(control), path(map));
  assert.deepEqual(map.globalHeat, {'60':2,'67':3});
  assert(Object.values(map.localHeat).some(m => m.byKey[60] === 2));
});
