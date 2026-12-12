import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {assessDfrLayer,assessDfrTransition,forecastDfr,makeHandState,reachability,reachabilityMap} from '../fingering-v2/dfr.mjs';
import {positionAndTransition} from '../fingering-v2/search.mjs';
import {contextualBeginnerTransitions} from './engine.mjs';
import {exactReferenceSearch} from './exact-reference.mjs';
import {experimentalProfile} from './profile.mjs';
const q=x=>new editor.Q(x);
const n=(id,key,finger,start=0,end=1)=>({id,key,finger,ids:[id],start:q(start),end:q(end),hand:'R',part:'p',voice:'1'});
const calibrated={assessPair:()=> 'NATURAL',assessPose:()=> 'NATURAL',assessAdaptation:()=> 'PASS'};
const hand=(shape,active=[],at=0,profile=calibrated)=>makeHandState({hand:'R',at:q(at),shape,active,profile});

test('DFR–007 checks the intersection of all geometrical and held anchors',()=>{
  const a=n('a',60,1), b=n('b',67,5);
  const profile={...calibrated,assessPair:({low,high})=>low.key===64&&high.key===67?'FORBIDDEN':'NATURAL'};
  assert.equal(reachability(hand([a],[a],0,profile),3,64).zone,'RELAXED');
  assert.equal(reachability(hand([a,b],[a,b],0,profile),3,64).reason,'PAIR_LIMIT');
});
test('DFR–008 keeps a finger busy until actual release',()=>{
  const a=n('a',60,1,0,2), b=n('b',64,3,0,3);
  const state=hand([a,b],[a,b]);
  assert.equal(reachability(state,1,62,{at:q(1)}).action,'BLOCKED');
  const released=reachability(state,1,62,{at:q(2)});
  assert.equal(released.action,'ADAPTATION');
  assert.equal(released.zone,'RELAXED');
});
test('DFR–009 verifies simultaneous attacks jointly',()=>{
  const state=hand([n('a',60,1)]);
  const a=n('x',64,2), b=n('y',67,2);
  assert.equal(reachability(state,2,64).zone,'RELAXED');
  assert.equal(reachability(state,2,67).zone,'RELAXED');
  assert.equal(assessDfrLayer(state,[a,b]).reason,'ACTIVE_CONTACT_CONFLICT');
});
test('DFR–010 preserves mutually exclusive configurations',()=>{
  const a=hand([n('a',60,1)]),b=hand([n('b',70,1)]);
  const x=reachabilityMap(a,[{key:64}])[1].entries[0];
  const y=reachabilityMap(b,[{key:64}])[1].entries[0];
  assert.notEqual(x.configurationId,y.configurationId);
});
test('DFR–011 does not infer trajectory from measured endpoints',()=>{
  const move={candidate:{TR:'TR02',applicability:'PASS'},from:[],to:[],held:[],time:{}};
  assert.equal(assessDfrTransition(calibrated,move).status,'UNKNOWN');
  assert.equal(assessDfrTransition({...calibrated,assessTrajectory:()=>({status:'FAIL',intermediate:['FORBIDDEN']})},move).status,'FAIL');
});
test('DFR–012 exposes TR03-B in an unresolved comparison',()=>{
  const from=n('a',72,1), to=n('b',71,2,1,2);
  const rows=contextualBeginnerTransitions({contact:from},{contact:to,change:true},[],{}, {dfr:true});
  const transfer=rows.find(row=>row.TR==='TR01'), crossing=rows.find(row=>row.TR==='TR03');
  assert.equal(transfer.applicability,'UNKNOWN');
  assert.equal(crossing.variant,'TR03-B');
  assert.equal(crossing.eligible,true);
  const move=positionAndTransition({shape:[from],active:[],last:from},[to],[],[to],'R',
    {dfr:true,handProfile:experimentalProfile,evaluateTransition:contextualBeginnerTransitions});
  assert.equal(move.transitions.find(row=>row.TR==='TR03').dfr.comparison,'UNRESOLVED');
});
test('DFR–013 refuses to elevate mixed or merely pairwise geometry',()=>{
  const a=n('a',60,1);
  const state=hand([a],[],1,experimentalProfile);
  for (const k of [61,62]) assert.equal(reachability(state,2,k).zone,'UNKNOWN');
});
test('DFR–014 enforces repeat binding when forecasting successive layers',()=>{
  const state=hand([n('a',60,1)]);
  const layers=[[{...n('b',64,2,1,2),lock:2,repeatPhase:'p'}],[{...n('c',64,3,2,3),lock:3,repeatPhase:'p'}]];
  assert.equal(forecastDfr(state,layers).status,'NO_COMFORTABLE_IN_POSITION_ROUTE');
  assert.equal(forecastDfr(state,layers,{maxChecks:1}).status,'INCOMPLETE');
});
test('DFR–015 does not teleport an anchorless state',()=>{
  assert.equal(reachability(hand([]),1,72).reason,'POSITION_UNKNOWN');
  const a=n('a',60,1);
  assert.notEqual(reachability(hand([a],[a],1),2,62).reason,'POSITION_UNKNOWN');
});
test('measured practical, outside-group, and explicit whole-hand veto remain distinct',()=>{
  const a=n('a',60,1);
  const practical=hand([a],[],0,{...calibrated,measured:{12:[1,2,3,3,4,5]},assessPair:()=> 'PRACTICAL'});
  assert.deepEqual(reachability(practical,2,65).deviation,['EXTENSION']);
  const shift=hand([a],[],0,{...calibrated,assessAdaptation:()=> 'REQUIRES_TRANSITION'});
  assert.equal(reachability(shift,1,62).requiresTransition,true);
  const veto=hand([a],[],0,{...calibrated,assessPose:()=> 'FORBIDDEN'});
  assert.equal(reachability(veto,2,62).zone,'OUT_OF_RANGE');
});
test('reference traversal attaches DFR evidence without pruning UNKNOWN trajectories',()=>{
  const a=n('a',72,1,0,1),b=n('b',71,2,1,2);
  const routes=[];
  const result=exactReferenceSearch([b],{initial:{shape:[a],last:a},required:new Map([['b',2]]),dfr:true,
    onRoute:route=>routes.push(route)});
  assert.equal(result.status,'COMPLETE');
  assert(routes.some(r=>r.path[0].transition?.variant==='TR03-B'&&r.status==='UNKNOWN'));
  assert(routes.every(r=>r.path[0].dfr));
});

test('DFR selects a calibrated crossing only when the same continuation requires another shift after transfer',()=>{
  const a=n('a',72,1,0,1),b=n('b',71,2,1,2);
  const continuation=[[{...n('c',72,3,2,3),lock:3}]];
  const profile={...calibrated,assessPose:()=> 'PASS',assessAdaptation:()=> 'REQUIRES_TRANSITION',
    assessTransition:()=>({geometry:true,timing:true}),
    assessTrajectory:({family})=>({status:'PASS',targetShape:[b,
      family==='TR01'?n('anchor',77,3):n('anchor',79,4)]})};
  const motion=positionAndTransition({shape:[a],active:[],last:a},[b],[],[b],'R',{
    dfr:true,handProfile:profile,dfrGoals:continuation,secondsBetween:()=>0.1,evaluateTransition:contextualBeginnerTransitions
  });
  assert.equal(motion.transitions.find(row=>row.TR==='TR01').dfr.continuation.status,'NO_COMFORTABLE_IN_POSITION_ROUTE');
  assert.equal(motion.selected.variant,'TR03-B');
  assert.equal(motion.selected.dfr.continuation.status,'PASS');
});
