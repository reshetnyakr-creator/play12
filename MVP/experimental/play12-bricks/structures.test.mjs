import assert from 'node:assert/strict';
import test from 'node:test';
import {libraryReferences} from './library-references.mjs';
import {partitionAt,recognizeBrickStructures} from './structures.mjs';

const library = libraryReferences();
function analyze(pitches, options = {}) {
  let id = 0;
  const groups = pitches.map((item, i) => {
    const t = options.times?.[i] ?? i;
    const att = (Array.isArray(item) ? item : [item]).map(note => ({
      id: ++id, p:note.key ?? note, e:t+(note.duration ?? 1), voice:note.voice ?? '1',
      sourceIds:note.sourceIds, measure:i < 2 ? '1' : '2'
    }));
    return {t, att,hold:[]};
  });
  const cuts = [0,...options.cuts ?? [],groups.length];
  const bricks = cuts.slice(1).map((end,i)=>({c:60+i, start:cuts[i],end:end-1}));
  const input = {groups,hand:options.hand ?? 'R',routes:[{id:'first',bricks}],patterns:options.patterns ?? []};
  const original = JSON.stringify(input);
  const result = recognizeBrickStructures(input,library);
  assert.equal(JSON.stringify(input),original);
  const route = result.routes[0];
  assert.deepEqual(route.bricks.map(({id,...brick})=>brick),bricks);
  for (const ordinal of new Set([0n,BigInt(route.partitionCount)-1n])) {
    const ids = partitionAt(route,ordinal).flatMap(key=>route.candidates[key].attackIds);
    assert.deepEqual(ids.sort((a,b)=>a-b),groups.flatMap(g=>g.att.map(n=>n.id)));
  }
  return {result,route,defaultTypes:route.defaultPartition.map(id=>route.candidates[id].type)};
}
const types = route => new Set(Object.values(route.candidates).map(n=>n.type));
const first = (route, type) => Object.values(route.candidates).find(c=>c.type===type);

test('MS01 repeats nest in MS02, retain real attacks, tie references and stage-1 patterns', () => {
  const {route,defaultTypes} = analyze([60,62,{key:62,sourceIds:['attack','tie-stop']},62,64,65],
    {patterns:[{id:7,len:4,occ:[{i:0,shift:0},{i:2,shift:2}]}]});
  assert.deepEqual(defaultTypes,['MS02']);
  const step = route.candidates[route.defaultPartition[0]];
  const repeat = route.candidates[step.nested[0]];
  assert.deepEqual(repeat.attackIds,[2,3,4]);
  assert.deepEqual(step.distances,[2,2,1]);
  assert.deepEqual(step.patternIds,[7]);
  assert.deepEqual(analyze([60,60]).defaultTypes,['MS01']);
  const tie = analyze([{key:60, duration:2, sourceIds:['start','tie-stop']},62],{times:[0,2]});
  assert.equal(tie.result.processedAttacks,2);
  assert.deepEqual(tie.result.groups[0].attacks[0].sourceIds,['start','tie-stop']);
});

test('MS02 and MS03 are directional; MS04 keeps the full reversal among alternatives', () => {
  assert.deepEqual(analyze([60,61,63]).defaultTypes,['MS02']);
  assert.deepEqual(analyze([64,62,61]).defaultTypes,['MS03']);
  const {route,defaultTypes} = analyze([60,62,64,66,64,62]);
  assert.deepEqual(defaultTypes,['MS04']);
  assert(types(route).has('MS02') && types(route).has('MS03'));
  const split = [];
  for(let i=0n;i<BigInt(route.partitionCount);i++) split.push(partitionAt(route,i));
  assert.equal(new Set(split.map(v=>v.join('|'))).size,split.length);
  assert(split.some(ids=>ids.some(id=>id.startsWith('MS02')) && ids.some(id=>id.startsWith('MS03'))));
});

test('MS05 exists without chord row and excludes previously held keys from attacks', () => {
  const {result,route,defaultTypes} = analyze([{key:59,duration:3,voice:'2'},[60,61,62],[60,61,62]]);
  assert(defaultTypes.includes('MS05'));
  const chord = first(route,'MS05');
  assert.deepEqual(chord.attackGroups,[[2,3,4],[5,6,7]]);
  assert.deepEqual(chord.library,[]);
  assert.deepEqual(result.groups[1].heldFrom,[1]);
  assert(!chord.attackIds.includes(1));
});

test('MS06 handles reordered full chord with an incomplete repeat and never invents chord rows', () => {
  const {route,defaultTypes} = analyze([67,60,64,60]);
  assert.deepEqual(defaultTypes,['MS06']);
  const chord = route.candidates[route.defaultPartition[0]];
  assert(chord.library[0].provenance.rowId);
  assert.deepEqual(chord.configuration,[60,64,67]);
  const unmatched = analyze([60,61,66]).route;
  assert(!types(unmatched).has('MS06'));
  assert(unmatched.excluded.some(rejection=>rejection.reason==='NO_EXACT_CHORD_ROW'));
});

test('MS07 joins multiple bricks only for a confirmed directional and phased continuation', () => {
  const yes = analyze([60,64,67,72,76,79,84],{cuts:[3,5]});
  assert.deepEqual(yes.defaultTypes,['MS07']);
  const structure = first(yes.route,'MS07');
  assert.deepEqual(structure.brickIds,['B1','B2','B3']);
  assert(structure.library[0].provenance.rowId.startsWith('ARP-'));
  const no = analyze([60,64,67,71],{cuts:[3]});
  assert(!types(no.route).has('MS07'));
  assert(no.defaultTypes.includes('MS06'));
  assert(no.route.excluded.some(item=>item.reason==='NO_LIBRARY_CONTINUATION'));
  const pause = analyze([60,64,67,72],{cuts:[3],times:[0,1,2,6]});
  assert(!types(pause.route).has('MS07'));
});

test('MS06 and MS08 compete, without losing any valid partition', () => {
  const {route} = analyze([60,64,60,64,67]);
  const variants = [];
  for(let i=0n;i<BigInt(route.partitionCount);i++) variants.push(partitionAt(route,i).map(id=>route.candidates[id].type));
  assert(variants.some(v=>v.includes('MS06')));
  assert(variants.some(v=>v.includes('MS08')));
});

test('MS10 and MS11 require simultaneity, repeat as one structure and work for the left hand', () => {
  const {route,defaultTypes} = analyze([[60,67],[60,67],[60,72],[60,72],60,72],{hand:'L'});
  assert.deepEqual(defaultTypes,['MS10','MS11','MS09']);
  assert.deepEqual(first(route,'MS10').attackGroups,[[1,2],[3,4]]);
  assert.deepEqual(first(route,'MS11').distances,[12]);
});

test('MS09 and MS12 fill gaps; rests, bricks and voices are real boundaries, bars are not', () => {
  assert.deepEqual(analyze([60,70,61]).defaultTypes,['MS09']);
  assert.deepEqual(analyze([60,62,64],{times:[0,1,4]}).defaultTypes,['MS09','MS12']);
  assert.deepEqual(analyze([60,62,64],{cuts:[2]}).defaultTypes,['MS09','MS12']);
  const voices = analyze([60,{key:62,voice:'2'},64]);
  assert(!types(voices.route).has('MS02'));
  assert.deepEqual(analyze([{key:60,duration:2},62,64]).defaultTypes,['MS02']);
});
