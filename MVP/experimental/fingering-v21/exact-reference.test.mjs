import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {exactReferenceSearch} from './exact-reference.mjs';
import {searchHand} from '../fingering-v2/search.mjs';

const attack=(id,key,start,end,lock)=>({
  id,ids:[id],hand:'R',voice:'1',part:'P1',key,start:new editor.Q(start),end:new editor.Q(end),lock
});
const known={assessPair:()=> 'PASS'};
const collect=(contacts,options={})=>{
  const paths=[];
  const result=exactReferenceSearch(contacts,{handProfile:known,...options,onRoute:x=>paths.push(x)});
  return {result,paths};
};

test('Cartesian reference checks all 25 finger tuples and rejects the five double contacts',()=>{
  const {result,paths}=collect([attack('a',60,0,1),attack('b',64,0,2)]);
  assert.equal(result.status,'COMPLETE');
  assert.equal(result.checked,25);
  assert.equal(result.rejections.ACTIVE_CONTACT_CONFLICT,5);
  assert.equal(result.routes.PASS,20);
  assert.equal(new Set(paths.map(p=>p.path[0].assignments.map(n=>n.finger).join(''))).size,20);
});
test('held fingers and exit commitments are independent of the assignment domain',()=>{
  const held={...attack('held',60,0,3),finger:1};
  const {result}=collect([attack('a',64,1,2)],{
    initial:{active:[held],shape:[held],last:held},
    exit:{at:new editor.Q(2),active:new Map([['held',1]])}
  });
  assert.equal(result.routes.PASS,4);
  assert.equal(result.rejections.ACTIVE_CONTACT_CONFLICT,1);
  const impossible=collect([attack('a',64,1,2)],{initial:{active:[held],shape:[held],last:held},
    exit:{at:new editor.Q(2),active:new Map([['held',3]])}});
  assert.equal(impossible.result.rejections.EXIT_OBLIGATION,4);
});
test('UNKNOWN, confirmed policy exclusion and unfinished traversal have distinct outcomes',()=>{
  const a=attack('a',60,0,1);
  const b=attack('b',72,0,1);
  const contacts=[a,b];
  const reasons=[];
  const {result}=collect(contacts,{handProfile:{assessPair:()=> 'UNKNOWN'},octavePolicy:'legacy-pair-gate',onReject:e=>reasons.push(e.kind)});
  assert.equal(result.routes.UNKNOWN,1);
  assert.equal(result.routes.PASS,0);
  assert(reasons.includes('POLICY'));
  assert.equal(collect(contacts,{maxChecks:1}).result.status,'INCOMPLETE');
});
test('a locked future occurrence exposes a complete shared signature lost by a width-one beam',()=>{
  const patternsForWindow=()=>new Map([[0,{key:'repeat',phase:0,occurrence:0,count:2}],
    [1,{key:'repeat',phase:0,occurrence:1,count:2}]]);
  const contacts=[attack('a',60,0,1),attack('b',60,1,2,4)];
  const {result,paths}=collect(contacts,{patternsForWindow});
  assert.equal(result.routes.PASS,1);
  assert.deepEqual(paths[0].path.map(layer=>layer.assignments[0].finger),[4,4]);
  const beam=searchHand(contacts,new Map(),{beamWidth:1,handProfile:known,exactRepeats:true,patternsFor:patternsForWindow});
  assert.equal(beam.results.at(-1).finger,null);
});
test('the reference generates calculated tuples even where a library plan selects one',()=>{
  const contacts=[attack('a',60,0,1),attack('b',64,0,1)];
  const template={rank:0,fingers:[1,3],provenance:{rowId:'synthetic'}};
  const ordinary=searchHand(contacts,new Map(),{handProfile:known,traceLayers:true,beamWidth:32,
    structuresFor:()=>({chords:new Map([['a',[template]]]),arps:[],broken:[]})});
  assert.deepEqual(ordinary.results.map(x=>x.finger),[1,3]);
  assert.equal(ordinary.decisionLayers[0].testedAlternatives.length,2);
  assert.equal(collect(contacts).paths.length,20);
});


test('removing the legacy octave-pair veto does not bypass measured limits or contacts',()=>{
  const contacts=[attack('a',60,0,1),attack('b',64,0,1),attack('c',72,0,1)];
  const required=new Map([['a',2],['b',3],['c',5]]);
  assert.equal(collect(contacts,{required}).result.routes.UNKNOWN,1);
  assert.equal(collect(contacts,{required,octavePolicy:'legacy-pair-gate'}).result.rejections.BEGINNER_OCTAVE_FINGERING_VIOLATION,1);
  const profile={assessPair:()=> 'FORBIDDEN'};
  assert.equal(collect(contacts,{required,handProfile:profile}).result.rejections.HAND_LIMIT,1);
});

test('an unresolved primary chord cannot withhold a confirmed complete candidate',()=>{
  const contacts=[attack('a',60,0,1),attack('b',64,0,1)];
  const structuresFor=()=>({chords:new Map([['a',[
    {rank:0,fingers:[1,3],provenance:{rowId:'primary'}},
    {rank:1,fingers:[1,2],provenance:{rowId:'alternate'}}
  ]]]),arps:[],broken:[]});
  const options={mode:'strict',structuresFor,handProfile:{assessPair:({high})=>high.finger===3?'UNKNOWN':'PASS'},
    rank:c=>[c[0],c[3],c[1],c[2]],beamWidth:4,maxStates:100};
  const baseline=searchHand(contacts,new Map(),options);
  assert(baseline.results.every(n=>n.finger==null));
  const corrected=searchHand(contacts,new Map(),{...options,preserveCoverage:true});
  assert.deepEqual(corrected.results.map(n=>n.finger),[1,2]);
  assert.deepEqual(corrected.libraryDecisions.map(d=>d.status),['UNRESOLVED','APPLIED']);
});

test('a repeat replay shares the original budget and leaves FE-10 in force',()=>{
  const p=()=>new Map([[0,{key:'p',phase:0,occurrence:0,count:2}],[71,{key:'p',phase:0,occurrence:1,count:2}]]);
  const notes=[attack('a',60,0,1),...Array.from({length:70},(_,i)=>attack('between'+i,62,i+1,i+2,3)),
    attack('b',60,71,72,4)];
  const result=searchHand(notes,new Map(),{beamWidth:1,maxStates:1200,budgetPortions:[400],
    recoverSearch:true,replayRepeatConflict:true,exactRepeats:true,patternsFor:p,handProfile:known,
    structuresFor:()=>({chords:new Map(),arps:[],broken:[]})});
  assert(result.search.visited<=1600);
  const replay=result.recovery.alternativeTraversal;
  assert.equal(replay.original.visited+replay.replay.visited,result.search.visited);
  assert.equal(replay.original.blocker.reason,'FE10_CONFLICT');
  assert.equal(result.results.at(-1).finger,null);
});
