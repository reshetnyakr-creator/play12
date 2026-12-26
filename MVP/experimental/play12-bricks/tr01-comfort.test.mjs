import test from 'node:test';
import assert from 'node:assert/strict';
import {compareTR01,describeTR01,tr01Key} from './tr01-comfort.mjs';

const setup=(patch={})=>describeTR01({
  from:{id:1,pitch:67,finger:2},to:{id:2,pitch:81,finger:4},centers:[69,79],leftWitness:[69],rightWitness:[79],
  holds:[],release:{notatedGap:0},neighbors:[],hand:'R', ...patch
});
test('TR01 describes the physical direction separately from the attack interval',()=>{
  const move=setup();
  assert.equal(move.direction,'RIGHT');
  assert.equal(move.distance,14);
  assert.deepEqual(move.handMovement,[10,10]);
  assert.deepEqual(move.configurationChange,[4,4]);
  assert.equal(move.comparable,true);
  assert.equal(move.comfort,'UNVERIFIED');
  assert.deepEqual(tr01Key(77),{midi:77,color:'синяя',symbol:'8'});
  const mirrored=setup({hand:'L',centers:[79,69],from:{id:1,pitch:81,finger:2},
    to:{id:2,pitch:67,finger:4},leftWitness:[79],rightWitness:[69]});
  assert.equal(mirrored.direction,'LEFT');
  assert.deepEqual(mirrored.handMovement,[-10,-10]);
});
test('footprint trade-offs and continuing holds do not prove discomfort',()=>{
  const first=setup();
  const tradeoff=setup({rightWitness:[78]});
  assert.equal(compareTR01(first,tradeoff),null);
  const held=setup({holds:[{id:7}]});
  assert.equal(held.comparable,false);
  assert.equal(compareTR01(first,held),null);
  assert.equal(compareTR01(first,setup({release:{notatedGap:-1}})),null);
});
test('at equal geometry, an established aligned continuation can prefer a non-green or non-fifth option',()=>{
  const next={id:3,finger:5};
  const less=setup({neighbors:[null,{...next,coordination:'REUSE_OTHER_KEY'}],to:{id:2,pitch:81,finger:5}});
  const more=setup({neighbors:[null,{...next,coordination:'ALIGNED'}],to:{id:2,pitch:81,finger:4}});
  assert.equal(compareTR01(more,less),-1);
  assert.equal(compareTR01(less,more),1);
});
