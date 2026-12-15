import assert from 'node:assert/strict';
import test from 'node:test';
import editor from '../../../editor/core.js';
import {connect,prepare,fingerState} from '../movement.mjs';
import {searchV3} from '../routes.mjs';
import {buildMaps} from '../maps.mjs';
import {movementEvidence} from '../../fingering-v2/movement-evidence.mjs';

const {Q}=editor;
const note=(id,key,finger,time)=>({id,key,finger,hand:'R',part:'P1',voice:'1',start:new Q(time),end:new Q(time+1)});
const profile={
  assessPair:()=> 'NATURAL',assessPose:()=> 'PASS',assessAdaptation:()=> 'PASS',
  assessTransition:()=>({geometry:true,timing:true,continuity:'CONTINUOUS'}),
  assessPreparation:({target})=>({status:target.finger===3?'PASS':'UNKNOWN',timing:true,geometry:true})
};
const position={id:'P',status:'EXPERIMENTAL'};
const options={handProfile:profile,secondsBetween:()=>1};

test('G07 gives different transition families separate endpoints and checks unlocked goals',()=>{
  const a=note('a',60,1,0), b=note('b',64,3,1), target=note('next',67,null,2);
  const state={position,active:[],shape:[a],last:a};
  const connected=connect(state,[],[b],[b],{...position,id:'Q'},false,options);
  const transfer=connected.motions.find(m=>m.selected.TR==='TR01');
  const adapted=connected.motions.find(m=>m.selected.TR==='TR02');
  assert.deepEqual(transfer.shape.map(n=>n.id),['b']);
  assert.deepEqual(adapted.shape.map(n=>n.id),['a','b']);
  const nextState={...state,active:[b],shape:adapted.shape};
  const post=fingerState(nextState,[b],[target],b.start,'R',options);
  assert.equal(post.maps.length,5);
  const preparation=prepare(nextState,adapted,[b],[target],options);
  assert.equal(preparation.find(p=>p.finger===3).status,'PASS');
  assert(preparation.filter(p=>p.finger!==3).every(p=>p.status==='UNKNOWN'));
  assert.deepEqual(prepare(nextState,adapted,[b],[target],{...options,ablations:{dfr:false}}),[]);
});

test('G09 confirms PM and FE14 independently of geometry',()=>{
  const a=note('a',60,2,0), b=note('b',62,1,1);
  const state={position,active:[],shape:[a],last:a};
  const linked=connect(state,[],[b],[b],{...position,id:'Q'},false,options);
  assert(linked.motions.some(m=>m.selected.TR==='TR01'));
  assert(!linked.motions.some(m=>m.selected.TR==='TR03'));
  assert.equal(linked.motions[0].transitions.find(t=>t.TR==='TR03').policyResolution,'SIMPLER_TRANSFER_AVAILABLE');
  const inside=connect(state,[],[b],[b],position,false,options);
  assert(inside.motions.every(m=>m.selected.TR!=='TR01'));
  const cross=inside.motions.find(m=>m.selected.TR==='TR03');
  assert.equal(cross.selected.applicability,'UNKNOWN');
  assert.equal(cross.selected.policyResolution,'ALTERNATIVES_UNRESOLVED');
});

test('G10 enforces the total per-hand verification budget across maps and portions',()=>{
  const notes=[60,60,62,64,69,72,76,78,79].map((key,i)=>note(String(i),key,null,i));
  assert(buildMaps(notes,profile,{}).maps.length>1);
  for(const [maxStates,budgetPortions] of [[0,[]],[1,[]],[1,[1,1]],[3,[]]]) {
    const r=searchV3(notes,new Map(),{...options,beamWidth:4,maxStates,budgetPortions});
    assert(r.search.visited<=maxStates+budgetPortions.reduce((a,b)=>a+b,0));
    assert.equal(r.results.length,notes.length);
    if(maxStates<=1&&!budgetPortions.length)assert(r.mapSearch.some(m=>m.status==='NOT_EVALUATED'));
  }
});

test('G06 keeps a sequential octave signal independent of simultaneity',()=>{
  const from=note('a',60,1,0), safe=note('b',72,5,1), other={...safe,finger:2};
  assert.equal(movementEvidence('R',{last:from,shape:[from]},[safe],[],[safe],profile).octaveDeviation,0);
  assert.equal(movementEvidence('R',{last:from,shape:[from]},[other],[],[other],profile).octaveDeviation,1);
});
