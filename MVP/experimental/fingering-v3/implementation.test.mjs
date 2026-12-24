import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {exactComponents, preflight} from './integration.mjs';
import {calculateV3} from './engine.mjs';
import {experimentalProfile} from '../fingering-v21/profile.mjs';

const Q = n => new editor.Q(n);
test('overlapping occurrences share a transitive component', () => {
  const links=exactComponents([{attacks:4,occurrences:[
    {attackIds:['a','b','c','d']},{attackIds:['b','c','d','e']}
  ]}],['a','b','c','d','e'].map(id=>[{id}]));
  assert.equal(new Set([...links.links.values()].map(l=>l[0].key)).size,1);
  assert.deepEqual([...links.last.values()],[4]);
});

test('preflight preserves library ranks and rejects a conflicting lock before search', () => {
  const note=(id,key,lock)=>({id,key,lock,hand:'R',start:Q(0),end:Q(1)});
  const map={bricks:[{id:'chord',type:'MS05',attackIds:['a','b','c'],notes:[note('a',60,1),note('b',64,2),note('c',67)],
    templates:[{id:'main',rank:0,fingers:[1,3,5]},{id:'alt',rank:1,fingers:[1,2,4]}]}]};
  const f=preflight(map,experimentalProfile,new Map());
  assert.deepEqual(f.map.bricks[0].templates.map(t=>t.rank),[1]);
  assert.deepEqual(f.lookups[0].checks.map(t=>t.outcome),['FAIL','UNKNOWN']);
});

test('normal API uses independent experimental flags and every attack links to chosen states', () => {
  const score={editor:{tempo:120},score:{parts:[{id:'P1',measures:[{events:[60,62,64,65,60,62,64,65].map((key,i)=>({
    id:'x'+i,kind:'note',hand:'R',voice:'1',pitch:{midi:key},editor_onset_q:String(i),duration_quarters:'1',
    editor_supported:true
  }))}]}]}};
  const run=opts=>calculateV3(editor,score,{}, {maxStates:1000,fullTrace:true,scoreHash:'fixture',...opts}).decisionTrace;
  const a=run({experimentalMode:'A'});
  const c=run({experimentalMode:'C'});
  const d=run({experimentalMode:'D',globalPM:false});
  assert.equal(a.summary.attacks,8);
  assert.equal(a.hands.R.integration,undefined);
  assert(c.hands.R.integration.graph);
  assert.equal(d.hands.R.integration.graph,null);
  assert(d.hands.R.integration.patterns.length);
  for(const trace of [a,c,d]) {
    const ids=new Set(trace.implementation.events.map(e=>e.decisionId));
    for(const e of trace.implementation.events)for(const id of e.parentDecisionIds)assert(ids.has(id),id);
    assert.deepEqual(trace.implementation.events.filter(e=>e.stage==='FINAL').map(e=>e.attackIds[0]).sort(),Object.keys(trace.attacks).sort());
    assert(trace.implementation.manifest.traceMode==='FULL_EXECUTED_SEARCH');
    assert(Object.values(trace.attacks).every(a=>a.assignment===null||a.assignment>=1&&a.assignment<=5));
  }
});
