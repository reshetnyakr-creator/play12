import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {forecastEvidence,compareDfrRoutes,targetHypotheses} from '../fingering-v2/dfr-decision.mjs';
import {makeHandState,reachability} from '../fingering-v2/dfr.mjs';
import {searchHand,positionAndTransition} from '../fingering-v2/search.mjs';
import {contextualBeginnerTransitions} from './engine.mjs';
import {exactReferenceSearch} from './exact-reference.mjs';
import {experimentalProfile as profile} from './profile.mjs';

const q=x=>new editor.Q(x);
const n=(id,key,start,finger,lock)=>({id,key,start:q(start),end:q(start+1),finger,lock,
  ids:[id],hand:'R',part:'p',voice:'1'});
const settings={dfr:true,handProfile:profile,beamWidth:16,mode:'experimental',movementQuality:true,
  profileOctavePolicy:true,traceLayers:true,rank:c=>[c[0],c[3],c[1],c[2],c[5],c[14],c[12],c[13],c[15],c[8],c[17],c[16],c[6]]};

test('a measured pair remains independently visible when the whole hand is unknown',()=>{
  const start=n('B4',71,0,2);
  const state=makeHandState({hand:'R',at:q(1),shape:[start],active:[],profile});
  const target=reachability(state,1,67);
  assert.equal(target.zone,'UNKNOWN');
  assert.equal(target.L1.status,'PASS');
  assert.equal(target.L1.facts[0].zone,'RELAXED');
  assert.deepEqual(target.L1.facts[0].limits,[2,2,2,7,9,11]);
  assert.equal(target.L2.status,'UNKNOWN');
});

test('native profile relaxed pair changes the real beam decision without confirming L2',()=>{
  const score=[n('C4',60,0),n('E4',64,1,undefined,4)];
  const previous=searchHand(score,new Map(),settings);
  const current=searchHand(score,new Map(),{...settings,functionalDfr:true});
  assert.deepEqual(previous.results.map(r=>r.finger),[1,4]);
  assert.deepEqual(current.results.map(r=>r.finger),[2,4]);
  const dfr=current.decisionLayers[0].dfrPreference;
  assert.equal(dfr.status,'PROVISIONAL_PREFERENCE');
  assert.equal(dfr.witness[0].steps[0].zone,'RELAXED');
  assert.equal(dfr.witness[0].confirmed,false);
});

test('uncalibrated mixed keyboard evidence does not change automatic assignment',()=>{
  const score=[n('C-sharp4',61,0),n('E4',64,1,undefined,4)];
  const previous=searchHand(score,new Map(),settings);
  const current=searchHand(score,new Map(),{...settings,functionalDfr:true});
  assert.deepEqual(current.results.map(r=>r.finger),previous.results.map(r=>r.finger));
  assert.equal(current.dfrUsage.preferred,0);
});

test('a pair advantage at one musical goal does not compensate worse known comfort at another',()=>{
  const goal=(zone,finger)=>({zone,finger,reposition:false,pairs:[]});
  const path=(...steps)=>({status:'REACHED',certainty:'CONDITIONAL',goals:['A','B'],paths:[{steps}]});
  assert.equal(compareDfrRoutes(path(goal('RELAXED','1'),goal('COMFORTABLE','2')),
    path(goal('COMFORTABLE','1'),goal('RELAXED','2'))),'INCOMPARABLE');
});

test('forecasts consider practical routes and reject an incompatible repeat or held key',()=>{
  const start=n('C4',60,0,1), f=n('F4',65,1,undefined,5);
  const opts={hand:'R',profile,initial:{active:[start],shape:[start],last:start},goals:[[f]]};
  const practical=[n('E4',64,1,undefined,5)];
  assert.equal(forecastEvidence({...opts,goals:[practical]}).paths[0]?.steps[0].zone,'PRACTICAL');
  assert.equal(forecastEvidence({...opts,goals:[[{...f,repeatPhase:'r'}]],bindings:new Map([['r','4']])}).paths.length,0);
  assert.equal(forecastEvidence({...opts,initial:{...opts.initial,active:[{...start,end:q(2)}]},
    goals:[[n('repeat',60,1)]]}).paths.length,0);
});

test('translated and crossing hypotheses preserve contacts and may share the minimum exit',()=>{
  const from=[n('A',69,0,1),n('C',72,0,2),n('E',76,0,4)];
  const active=[n('B',71,1,2)];
  const input={hand:'R',profile,from,active};
  const transfer=targetHypotheses({...input,family:'TR01'});
  const crossing=targetHypotheses({...input,family:'TR03'});
  assert.deepEqual(transfer[0],crossing[0]);
  assert.equal(transfer[1].kind,'TRANSLATED_FORM');
  assert.equal(crossing[1].kind,'POST_CROSSING_COMPATIBLE_LANDMARKS');
  for(const hypothesis of [...transfer,...crossing]) assert(hypothesis.shape.includes(active[0]));
});

test('an unresolved transfer and crossing both receive L4 and exact retention',()=>{
  const a=n('C5',72,0,1), b=n('B4',71,1,2), g=n('G4',67,2,undefined,1);
  const initial={shape:[a],last:a,active:[a],patterns:new Map()};
  const options={...settings,functionalDfr:true,dfrReference:true,dfrGoals:[[g]],evaluateTransition:contextualBeginnerTransitions};
  const motion=positionAndTransition(initial,[b],[],[b],'R',options);
  for(const family of ['TR01','TR03']) {
    const transition=motion.transitions.find(t=>t.TR===family);
    assert.equal(transition.dfr.L3.status,'UNKNOWN');
    assert.equal(transition.dfr.targets[0].L4.status,'REACHED');
  }
  const result=exactReferenceSearch([b,g],{initial,required:new Map([['B4',2]]),dfr:true,functionalDfr:true,
    transitionFilter:(t,i)=>!!i||t?.variant==='TR03-B'});
  assert.equal(result.routes.PASS,0);
  assert(result.routes.UNKNOWN>0);
});

test('an unknown transfer is not a veto when a matched exit establishes a real crossing advantage',()=>{
  const prior=n('C5',72,0,1), entry=n('B4',71,1,2), goal=n('G4',67,2,undefined,1);
  const profileWithObservedExits={...profile,assessAdaptation:()=> 'PASS',assessTrajectory:({family})=>({
    status:'UNKNOWN',
    targetShape:[entry,family==='TR01'?prior:{...prior,key:67}],
    reason:'TIMING_UNMEASURED'
  })};
  const functional=positionAndTransition({shape:[prior],last:prior,active:[prior],patterns:new Map()},
    [entry],[],[entry],'R',{...settings,handProfile:profileWithObservedExits,positionContinuity:true,
      evaluateTransition:contextualBeginnerTransitions,functionalDfr:true,dfrGoals:[[goal]]});
  assert.equal(functional.transitions.find(t=>t.TR==='TR01').applicability,'UNKNOWN');
  assert.equal(functional.transitions.find(t=>t.TR==='TR03').dfr.comparisons[0].status,'PROVISIONAL_PREFERENCE');
  assert.equal(functional.selected.variant,'TR03-B');
  assert.equal(functional.selected.applicability,'UNKNOWN');
});
