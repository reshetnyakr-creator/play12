'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {snapshot, run} = require('./engine.cjs');
const {Q} = require('../../../editor/core');

function fixture({left = 3, right = 2, leftStart = 0, leftKey = 62,
  locks = {}, occupied, reattack = false} = {}) {
  const notes = [];
  function add(id, hand, midi, start, duration) {
    const staff = hand === 'R' ? 1 : 2;
    notes.push({
      id, kind: 'note', hand, staff, voice: String(staff), pitch: {midi},
      start_quarters: String(start), editor_onset_q: String(start),
      duration_quarters: String(duration), editor_supported: true, ties:[]
    });
  }
  add('r', 'R', 62, 0, right);
  add('l', 'L', leftKey, leftStart, left);
  if (occupied) {
    for (const midi of occupied === 'R' ? [63,64,65,66,67] : [57,58,59,60,61])
      add('occupied-' + midi, occupied, midi, 0, 3);
  }
  if (reattack) add('later', 'R', 62, 2, 1);
  const score = {score:{parts:[{id:'P1', measures:[{events:notes}]}]}, editor:{sharedUnison:true}};
  const prepared = snapshot(score,{manual:locks});
  const result = run(prepared);
  assert.deepEqual(result.score, score);
  assert.equal(result.validation.ok,true, result.validation.failures.join(', '));
  return result;
}

const common = result => result.contacts.filter(contact => contact.ids.includes('l') && contact.ids.includes('r'));

for (const [id, left, right, duration] of [['T01',2,2,2],['T02',3,2,3],['T03',2,3,3]]) {
  test(id + ' one contact retains the latest written end', () => {
    const result = fixture({left,right});
    const [contact] = common(result);
    assert.equal(common(result).length,1);
    assert.equal(new Q(contact.end).cmp(duration),0);
    assert.equal(result.assignments.r.finger,result.assignments.l.finger);
    assert.ok(result.assignments.r.finger);
  });
}

test('T04–T06 differing attacks, different keys and incompatible locks do not merge', () => {
  for (const options of [{leftStart:1},{leftKey:61},{locks:{r:1,l:2}}])
    assert.equal(common(fixture(options)).length,0);
});

test('T07 compatible locks are retained and constrain the physical owner', () => {
  for (const id of ['r','l']) {
    const result = fixture({locks:{[id]:2}});
    assert.equal(common(result)[0].id,id);
    assert.equal(result.assignments[id].status,'manual');
    assert.equal(result.assignments.r.finger,2);
    assert.equal(result.assignments.l.finger,2);
  }
});

test('T08–T09 musical capacity determines owner, even when the other note is longer', () => {
  for (const occupied of ['R','L']) {
    const result = fixture({occupied,left:occupied === 'L' ? 3 : 2,right:occupied === 'R' ? 3 : 2});
    assert.equal(common(result)[0].hand,occupied === 'R' ? 'L' : 'R');
    assert.ok(Object.values(result.assignments).every(assignment => assignment.finger != null));
    assert.deepEqual(result.releases,[]);
  }
});

test('T10 a later attack is a separate contact and requires release before its start', () => {
  const result = fixture({reattack:true});
  const [first] = common(result);
  const later = result.contacts.find(contact => contact.id === 'later');
  assert.equal(first.ids.includes('later'),false);
  assert.ok(new Q(first.end).cmp(later.start)<0);
  assert.ok(result.resets.some(reset => reset.id === first.id && reset.next.includes('later')));
  assert.ok(result.assignments.later.finger);
});
