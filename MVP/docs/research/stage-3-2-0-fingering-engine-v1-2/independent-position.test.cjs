'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {orderedPose,inspectLayers}=require('./independent-position.cjs');
const {comfortSpan}=require('../../../editor/beginner.json');

test('Independent ordered witness rejects incompatible history despite feasible adjacent pairs',()=>{
  for(const hand of ['R','L']){
    const sign=hand==='R'?1:-1;
    const contacts=[{finger:1,key:60},{finger:2,key:60+sign*2},{finger:1,key:60+sign}];
    assert.ok(orderedPose(contacts.slice(0,2),hand,comfortSpan));
    assert.ok(orderedPose(contacts.slice(1),hand,comfortSpan));
    const trace=inspectLayers(contacts.map(c=>({active:[c]})),hand,comfortSpan);
    assert.deepEqual(trace.map(x=>x.transfer),[false,false,true]);
    assert.equal(trace[2].previousPositionWitness,null);
    assert.ok(trace[2].newPositionWitness);
    assert.equal(inspectLayers(contacts.map((c,i)=>({active:[c],breakBefore:i===2})),hand,comfortSpan)[2].transfer,false);
  }
});
test('Independent witness checks span through an unplayed finger',()=>{
  const keys=[{finger:2,key:60},{finger:4,key:65}];
  assert.ok(orderedPose(keys,'R',comfortSpan));
  assert.equal(orderedPose(keys,'R',{...comfortSpan,'2-3':2,'3-4':2}),null);
});

test('Known L2 defect: executable complete competing paths on MIDI 60–62–61',()=>{
  // The core produces the path under test, never the expected witness.
  const {run}=require('./engine.cjs');
  const profile=require('../../../editor/beginner.json');
  const keys=[60,62,61];
  const contacts=keys.map((key,i)=>({id:'n'+i,ids:['n'+i],key,hand:'R',start:String(i),end:String(i+1)}));
  const events=Object.fromEntries(contacts.map(c=>[c.id,{...c,voice:'1'}]));
  const oraclePath=[1,3,2];
  const witness=fingers=>inspectLayers(keys.map((key,i)=>({active:[{key,finger:fingers[i]}]})),
    'R',profile.comfortSpan);
  assert.ok(witness(oraclePath).every(x=>x.previousPositionWitness&&!x.transfer));
  assert.ok(oraclePath.slice(1).every((f,i)=>(f-oraclePath[i])*(keys[i+1]-keys[i])>0));
  for(const scale of [0,-1e6,1e6]){
    const weights=Object.fromEntries(Object.keys(profile.weights).map(k=>[k,scale]));
    const result=run({score:{events},events,contacts,manual:{},chords:[],profile:{...profile,weights}});
    const actual=contacts.map(c=>result.map[c.id]);
    assert.ok(result.validation.ok);
    assert.ok(witness(actual).some(x=>x.transfer),'known failure has disappeared: update the acceptance disposition');
  }
});
