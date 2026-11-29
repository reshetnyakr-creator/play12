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

test('UAS-L2-001: a witnessed common position precedes adjacent fingers',()=>{
  const {run}=require('./engine.cjs');
  const profile=require('../../../editor/beginner.json');
  for(const hand of ['R','L'])for(const line of [[0,2,1],[1,2,0]])for(const held of [false,true]){
    const direction=hand==='R'?1:-1;
    const keys=line.map(d=>60+direction*d);
    if(held)keys.push(60+direction*4);
    const contacts=keys.map((key,i)=>({id:'n'+i,ids:['n'+i],key,hand,
      start:String(i===3?0:i),end:String(i===3?3:i+1)}));
    const events=Object.fromEntries(contacts.map((c,i)=>[c.id,{...c,voice:i===3?'hold':'1'}]));
    const layers=fingers=>keys.slice(0,3).map((key,i)=>({active:[
      {key,finger:fingers[i]},...(held?[{key:keys[3],finger:fingers[3]}]:[])
    ]}));
    const witness=fingers=>inspectLayers(layers(fingers),hand,profile.comfortSpan);
    const oraclePath=keys.slice(0,3).map(key=>[1,2,3][(key-60)*direction]);
    if(held)oraclePath.push(4);
    assert.ok(witness(oraclePath).every(x=>x.previousPositionWitness&&!x.transfer));
    for(const scale of [0,-1e6,1e6]){
      const weights=Object.fromEntries(Object.keys(profile.weights).map(k=>[k,scale]));
      const result=run({score:{events},events,contacts,manual:{},chords:[],profile:{...profile,weights}});
      const actual=contacts.map(c=>result.map[c.id]);
      assert.ok(result.validation.ok);
      assert.ok(actual.every(Number.isInteger));
      assert.ok(witness(actual).every(x=>x.previousPositionWitness&&!x.transfer),
        JSON.stringify({hand,line,held,scale,actual}));
      assert.ok(actual.slice(1,3).every((f,i)=>(f-actual[i])*(keys[i+1]-keys[i])*direction>0));
      if(hand==='R'&&!held&&line[0]===0)assert.deepEqual(actual,[1,3,2]);
    }
  }
});
