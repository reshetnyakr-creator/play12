import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {experimentalProfile} from '../fingering-v21/profile.mjs';
import {globalPositionMap} from './global-position-map.mjs';
import {exactPatterns} from './global-patterns.mjs';

const Q = value => new editor.Q(value);
const note = (id, key, time, duration = 1, extra = {}) => ({
  id: String(id), key, start: Q(time), end: Q(time + duration), hand: 'R', ...extra
});
const line = (pitches, offset = 0, prefix = '') => pitches.map((key, index) => note(prefix + index, key, offset + index));
const apply = (contacts, options, profile = experimentalProfile) => globalPositionMap(contacts, contacts[0]?.hand ?? 'R', profile, options);
const byFragment = (r, ids) => r.patterns.find(p => p.occurrences.some(o => o.attackIds.join(',') === ids.join(',')));

test('fixed anchors survive adaptations and cannot drift over a staircase', () => {
  const r = apply(line([60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73]));
  assert(r.primary.length > 1);
  for (const s of r.primary) {
    for (const row of r.rows.slice(s.startLayer, s.endLayer + 1)) {
      const c = row.candidates.find(c => c.id === s.positionId);
      assert.equal(c.referenceKey, s.referenceKey);
      assert.equal(s.center, null);
      assert(row.requiredKeys.every(key => key >= s.referenceKey - 3 && key <= s.referenceKey + 9));
    }
  }
  const adaptation = apply([note('s', 60, 0), note('h', 60, 1, 2), note('p', 68, 2)]);
  assert(adaptation.rows[2].candidates.some(c => c.referenceKey === 60 && c.zone === 'ADAPTATION'));
});

test('return to an equivalent position retains its identity in both hands', () => {
  for (const hand of ['R', 'L']) {
    const notes = line([60, 60, 84, 84, 60, 60]).map(n => ({...n, hand}));
    const r = apply(notes);
    assert.deepEqual(r.primary.map(s => s.return), [false, false, true]);
    assert.equal(r.primary[0].positionId, r.primary[2].positionId);
    assert.equal(r.primary.flatMap(s => s.attackIds).length, notes.length);
  }
});

test('alternative graph preserves departures, returns and possible earlier boundary', () => {
  const r = apply(line([60, 63, 65, 67, 75]));
  assert(r.alternatives.some(a => a.reason === 'EARLIER_BOUNDARY'));
  const r2 = apply(line([60, 65, 67, 65, 60]));
  assert(r2.alternatives.some(a => a.reason === 'DEPART_AND_RETURN'));
  assert(r2.alternatives.every(a => a.status === 'OPEN'));
});

test('detect exact absolute repeats across bars and keep contexts and all occurrences', () => {
  const pitches = [60, 62, 64, 65];
  const r = apply([...line(pitches, 0, 'a'), ...line(pitches, 6, 'b'), ...line(pitches, 12, 'c'),
    ...line(pitches.map(p => p + 1), 18, 'x')].map((n, i) => ({...n, measure: Math.floor(i / 3)})));
  const pattern = byFragment(r, ['a0', 'a1', 'a2', 'a3']);
  assert(pattern);
  assert.equal(pattern.occurrences.length, 3);
  assert.deepEqual(pattern.occurrences.map(o => o.startLayer), [0, 4, 8]);
  assert(pattern.occurrences.every(o => o.context));
});

test('duration, simultaneous grouping, and internal holds distinguish patterns', () => {
  const a = line([60, 62, 64, 65], 0, 'a');
  const b = line([60, 62, 64, 65], 5, 'b');
  b[0] = note('b0', 60, 5, 2);
  assert.equal(apply([...a, ...b]).patterns.length, 0);
  const c = [note('c0', 60, 10), note('c1', 62, 10), note('c2', 64, 12), note('c3', 65, 13)];
  assert.equal(apply([...a, ...c]).patterns.length, 0);
  assert.equal(exactPatterns('R', [], []).patterns.length, 0);
});

test('external holds constrain coverage and incompatible context leaves the Pattern ID', () => {
  const r = apply([note('hold', 84, 0, 6), ...line([60, 62, 64, 65], 1, 'a'),
    ...line([60, 62, 64, 65], 10, 'b')], {synchronize: true});
  const p = byFragment(r, ['a0', 'a1', 'a2', 'a3']);
  assert(p);
  assert.deepEqual(p.occurrences[0].context.heldAtEntry.map(n => n.id), ['hold']);
  assert.equal(r.rows[1].reason, 'OUTSIDE_PROPOSAL_ENVELOPE');
  assert.equal(r.repeatDecisions.find(d => d.patternId === p.id).outcome, 'NO_COMMON_PROPOSAL');
  assert.equal(r.primary.flatMap(s => s.attackIds).length, 9);
});

test('use existing Hand Profile veto and preserve attacks and UNKNOWN', () => {
  const contacts = [note('held', 60, 0, 3, {lock: 2}), note('attack', 63, 1, 1, {lock: 3})];
  const blocked = apply(contacts, {}, {assessPair: () => 'FORBIDDEN'});
  assert.equal(blocked.rows[1].reason, 'NO_LOCAL_PROFILE_WITNESS');
  assert.deepEqual(blocked.rows[1].heldIds, ['held']);
  assert.equal(blocked.primary.flatMap(s => s.attackIds).length, 2);
  const unknown = apply(contacts, {}, {assessPair: () => 'UNKNOWN'});
  assert.equal(unknown.rows[1].evidence.status, 'UNKNOWN');
  assert(unknown.rows[1].candidates.some(c => c.id !== null));
});

test('modes B and C differ in analysis only, D can share a provisional route', () => {
  const phrase = [50, 60, 62, 64, 65, 76];
  const notes = [0, 12, 24].flatMap((t, i) => line(phrase, t, 'm' + i));
  const b = apply(notes, {recognize: false});
  const c = apply(notes);
  const d = apply(notes, {synchronize: true});
  assert.equal(b.patterns.length, 0);
  const route = r => r.primary.map(({patternIds, ...segment}) => segment);
  assert.deepEqual(route(b), route(c));
  assert(c.primary.some(s => s.patternIds.length));
  assert(c.repeatDecisions.every(decision => decision.outcome === 'DISABLED'));
  // Complete occurrences at the piece boundaries have different contexts.
  assert(d.repeatDecisions.some(decision => !decision.contextEqual));
  assert.deepEqual(d.primary.flatMap(s => s.attackIds), notes.map(n => n.id));

  const shared = apply(line([60, 62, 64, 65, 60, 62, 64, 65]), {synchronize: true});
  assert(shared.repeatDecisions.some(decision => decision.outcome === 'SHARED_POSITIONAL_PROPOSAL'));
  assert(shared.repeatDecisions.every(decision => decision.transitionStatus === 'UNVERIFIED'));
});

test('coverage boundary is separate from the unknown center; zones cannot eliminate a retained route', () => {
  const r = apply(line([60, 63, 65, 67, 72]));
  assert.equal(r.primary.length, 1);
  assert(r.primary[0].zones.includes('EXTENSION'));
  assert.equal(r.primary[0].center, null);
  const position = r.positions.find(p => p.id === r.primary[0].positionId);
  assert.equal(position.envelope.BASE[0], position.referenceKey);
  assert(r.alternativeRoutes[0].segments.length > 1);
  assert.equal(r.comfortComparison, 'UNKNOWN_NO_CALIBRATED_CENTER_OR_TRAJECTORY');
});

test('singletons report unknown central fingers, while witnessed pairs contribute only local heat evidence', () => {
  const lone = apply([note('solo', 67, 0)]);
  assert.deepEqual(lone.centralization.byKey[67], {UNKNOWN:1});
  assert.equal(lone.rows[0].centralization[0].reason, 'NO_SPATIAL_ANCHORS');
  const pair = apply([note('low', 67, 0, 1, {lock:2}), note('high', 71, 0, 1, {lock:4})]);
  assert.deepEqual(pair.centralization.byKey[67], {LOCAL_PAIR_WITNESS:1});
  assert.deepEqual(pair.rows[0].centralization[0].fingers.confirmed, [2]);
  assert.equal(pair.centralization.rankingContribution, null);
});
