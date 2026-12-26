import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeBrickTransitions} from './transitions.mjs';

const standard = {outer:[-5,5],reachableOffsets:[-5,-4,-3,-2,-1,0,1,2,3,4,5]};
function fixture(from, to, {hand='R', centers=[60,62], frame=standard, releases={}, time=1} = {}) {
  let seq = 0;
  const attacks = (keys,t) => [keys].flat().map(pitch => {
    const id = ++seq;
    return {pitch,id,time:t,end:releases[id] ?? t+1};
  });
  const outgoing = attacks(from,0), incoming = attacks(to,time);
  const input = {hand,frame,groups:[
    {time:0,attacks:outgoing,heldFrom:[]},
    {time,attacks:incoming,heldFrom:outgoing.filter(n=>n.end>time).map(n=>n.id)}
  ],routes:[{id:'route-1',bricks:centers.map((c,i)=>({c,id:'B'+(i+1),start:i,end:i}))}]};
  const before = JSON.stringify(input);
  const report = analyzeBrickTransitions(input);
  assert.equal(JSON.stringify(input),before);
  const stable = report => JSON.stringify(report,(key,value)=>key==='elapsedMs'?undefined:value);
  assert.equal(stable(analyzeBrickTransitions(input)),stable(report));
  return report.routes[0];
}

test('TR01 can propose a transfer left or right at any distance including same-key reattack',()=>{
  for (const pitch of [43,55,59,60,61,65,78]) {
    const b = fixture(60,pitch).boundaries[0];
    assert.equal(b.mechanisms.TR01.status,'POTENTIAL');
    assert.equal(b.combinations[0].distance,Math.abs(pitch-60));
  }
  const b = fixture(60,60).boundaries[0];
  assert.equal(b.mechanisms.TR04.status,'EXCLUDED');
  assert.equal(b.mechanisms.TR02.combinations[0].reasons[0],'NO_KEY_MOVEMENT');
});

test('TR02 and TR03 mirror by hand and classify every beginner distance 1–6',()=>{
  for (const hand of ['R','L']) for (const direction of [-1,1]) for (const distance of [1,2,3,4,5,6]) {
    const b = fixture(60,60+direction*distance,{hand}).boundaries[0];
    const under = direction===1 ? hand==='R' : hand==='L';
    const good = under ? 'TR02' : 'TR03', other = under ? 'TR03' : 'TR02';
    assert.equal(b.mechanisms[good].status,distance<=4?'POTENTIAL':'EXCLUDED');
    assert.equal(b.mechanisms[other].status,'EXCLUDED');
    assert(b.mechanisms[other].combinations[0].reasons.includes('DIRECTION_INCOMPATIBLE'));
    if(distance>4) assert(b.mechanisms[good].combinations[0].reasons.includes('DISTANCE_ABOVE_FOUR_SEMITONES'));
  }
});

test('TR04 can propose a change only on a contact held across both modeled frames',()=>{
  const b = fixture(60,62,{releases:{1:2}}).boundaries[0];
  assert.deepEqual(b.potential,['TR01','TR02','TR04']);
  assert.deepEqual(b.mechanisms.TR04.heldAttackIds,[1]);
  assert.equal(b.holds[0].key,60);
  assert(b.mechanisms.TR01.reasons.includes('CONTINUOUS_HOLDS_REQUIRE_CHECK'));
  assert.equal(fixture(60,62,{releases:{1:1}}).boundaries[0].mechanisms.TR04.status,'EXCLUDED');
  const missing = fixture(60,62,{releases:{1:2},frame:null}).boundaries[0];
  assert.equal(missing.mechanisms.TR04.status,'UNDETERMINED');
  assert.equal(missing.mechanisms.TR01.status,'POTENTIAL');
});

test('a continuing hold outside either frame can block a boundary in the model',()=>{
  const route = fixture(60,62,{centers:[60,72],releases:{1:4}});
  assert.deepEqual(route.boundaries[0].potential,[]);
  assert.equal(route.boundaries[0].problematic,true);
  assert.equal(route.summary.problematic,1);
  for(const code of ['TR01','TR02','TR04'])
    assert(route.boundaries[0].mechanisms[code].reasons.includes('HELD_KEY_OUTSIDE_ONE_POSITION_FRAME'));
});

test('simultaneous attack groups keep all key combinations and their source IDs',()=>{
  const route = fixture([60,62,62],[61,66]);
  const b = route.boundaries[0];
  assert.equal(b.combinations.length,4);
  assert.deepEqual(b.combinations[2].from.attackIds,[2,3]);
  assert.deepEqual(b.potential,['TR01','TR02','TR03']);
  assert.deepEqual(route.summary.distanceDistribution,{1:2,4:1,6:1});
  assert.equal(route.summary.uniqueMechanism,0);
  assert.equal(route.summary.multipleMechanisms,1);
  assert.equal(route.summary.combinations,4);
});

test('unresolved positions are distinct from a known lack of position change',()=>{
  const unknown = fixture(60,62,{centers:[null,62]}).boundaries[0];
  assert.equal(unknown.problematic,true);
  assert.equal(unknown.hasUndeterminedChecks,true);
  assert.equal(unknown.mechanisms.TR01.status,'UNDETERMINED');
  const same = fixture(60,62,{centers:[60,60]}).boundaries[0];
  assert.equal(same.mechanisms.TR01.status,'EXCLUDED');
  assert.deepEqual(same.fromPosition,same.toPosition);
});

test('a sustained contact may start before the outgoing group; exact release does not carry',()=>{
  const groups = [
    {time:0,attacks:[{id:'a',pitch:60,time:0,end:3}],heldFrom:[]},
    {time:1,attacks:[{id:'b',pitch:67,time:1,end:2}],heldFrom:['a']},
    {time:2,attacks:[{id:'c',pitch:65,time:2,end:3}],heldFrom:['a']}
  ];
  const routes = [{id:'r',bricks:[{id:'B1',c:60,start:0,end:1},{id:'B2',c:63,start:2,end:2}]}];
  const b = analyzeBrickTransitions({hand:'L',groups,routes,frame:standard}).routes[0].boundaries[0];
  assert.deepEqual(b.holds.map(h=>h.attackId),['a']);
  assert.equal(b.mechanisms.TR04.status,'POTENTIAL');
});
