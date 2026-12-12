import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {layersFor} from '../fingering-v2/structures.mjs';
import {libraryPriority} from '../fingering-v2/priority.mjs';
import {searchHand} from '../fingering-v2/search.mjs';
import {checkPreparation,compareFpa,createFpaWindow,decideFpa,fpaStateKey,mergeVariants,
  preparationRequirements,ready,transitionContract,verification} from '../fingering-v2/fpa.mjs';
import {exactReferenceSearch} from './exact-reference.mjs';
import {calculateV21} from './engine.mjs';
import {experimentalProfile} from './profile.mjs';
import {diagnosticConstraint,diagnostics,loadHappyBirthday,settings} from './fpa-study.mjs';

const q=x=>new editor.Q(x);
const n=(id,key,start,finger,end=start+1)=>({id,ids:[id],key,finger,start:q(start),end:q(end),hand:'R',part:'P1',voice:'1'});
const route=(id,value,extra={})=>({id,scope:['a','b'],facts:[{id:'a:pair',criteria:['K01'],value}],complete:true,...extra});
const domain={hand:'R',active:[],shape:[]};

test('FPA–T01 shared motor attacks, held notes and independent groups',()=>{
  const held={...n('hold',60,0,undefined,5),lock:1};
  const a={...n('shared',67,1),lock:5}, b={...n('repeated',67,2),lock:5};
  const recognize=()=>({chords:new Map(),arps:[],broken:[],motorCandidates:[
    {id:'ms1',attackRefs:['hold','shared']},{id:'ms2',attackRefs:['shared','repeated']}]});
  const result=searchHand([held,a,b],new Map(),{fpa:true,maxStates:300,handProfile:experimentalProfile,
    traceLayers:true,structuresFor:recognize});
  assert.deepEqual(result.results.map(row=>row.finger),[1,5,5]);
  const [,middle,last]=result.decisionLayers;
  assert.equal(middle.groupId,last.groupId);
  assert.deepEqual(middle.fpa.openStructures,['ms1','ms2']);
  assert.equal(last.priorContacts[0].id,'hold');
  assert.notEqual(middle.attackRefs[0],last.attackRefs[0]);
});
test('FPA–T02 equivalent effects combine origins; different effects remain',()=>{
  const items=['primary','alternative','calculated'].map(id=>({...domain,effect:'TR01',origins:[id]}));
  const actual=mergeVariants([...items,{...domain,effect:'TR02',origins:['template']}]);
  assert.equal(actual.length,2);
  assert.deepEqual(actual[0].origins,['alternative','calculated','primary']);
});
test('FPA–T03 distinguish obligatory and voluntary anchors and retain L1',()=>{
  const a=n('a',71,0,2,2);
  const blocked=ready({...domain,active:[a],shape:[a]},{finger:2,key:67,event:'b',at:q(1)},experimentalProfile);
  assert.equal(blocked.status,'NOT_READY');
  assert.equal(blocked.evidence.source,'MUSICAL_OBLIGATION');
  const voluntary=ready({...domain,shape:[a]},{finger:2,key:67,event:'b',at:q(2),phase:'AFTER_RELEASE'},experimentalProfile);
  assert.notEqual(voluntary.evidence.source,'MUSICAL_OBLIGATION');
  const pair=ready({...domain,shape:[a]},{finger:1,key:67,event:'b',at:q(2),deadline:q(3)},experimentalProfile);
  assert.equal(pair.evidence.L1.facts[0].zone,'RELAXED');
  assert.equal(pair.evidence.L2.status,'UNKNOWN');
  assert.equal(pair.deadlineQ,'3/1');
});
test('FPA–T04 verdict domains preserve source and epistemic status',()=>{
  const results=[verification('PHYSICAL','FAIL','HAND_PROFILE'),verification('MUSICAL','FAIL','MANUAL_LOCK'),
    transitionContract({TR:'TR04',applicability:'FAIL'}).preconditions[1],
    transitionContract({TR:'TR06'}).preconditions[0],verification('TIMING','UNKNOWN','SCORE_TIME')];
  assert.deepEqual(results.map(x=>[x.domain,x.status]),[['PHYSICAL','FAIL'],['MUSICAL','FAIL'],['PEDAGOGICAL','FAIL'],
    ['PHYSICAL','NOT_EVALUATED'],['TIMING','UNKNOWN']]);
  assert.equal(new Set(results.map(r=>r.source)).size,5);
});
test('FPA–T05 continuation identity preserves owner, release and repeat bindings',()=>{
  const a=n('a',60,0,1,2);
  const shape={...domain,active:[a],last:a,patterns:new Map([['r#0','2']])};
  const variants=[shape,{...shape,active:[{...a,owner:2}]},{...shape,active:[{...a,end:q(3)}]},
    {...shape,patterns:new Map([['r#0','3']])}];
  assert.equal(new Set(variants.map(fpaStateKey)).size,4);
  assert.equal(exactReferenceSearch([n('b',62,1)],{initial:shape,
    patternsForWindow:()=>new Map([[0,{key:'r',phase:0}]]),
    exit:{repeats:new Map([['r#0','2']])}}).routes.PASS,1);
});
test('FPA–T06 FREE and DIRECT do not certify READY; evidence is addressable',()=>{
  const a=n('a',71,0,2,2);
  const state={...domain,shape:[a]};
  const query={finger:1,key:67,event:'b',at:q(1)};
  const first=ready(state,query,experimentalProfile);
  assert.equal(first.occupancy,'FREE');
  assert.equal(first.evidence.action,'DIRECT');
  assert.equal(first.status,'UNKNOWN');
  const observed={...state,preparationEvidence:[{event:'b',action:'ATTACK',phase:'ATTACK',at:q(0),finger:1,key:67}]};
  assert.equal(ready(observed,query,experimentalProfile).status,'READY');
  assert.equal(ready(observed,{...query,event:'c'},experimentalProfile).status,'UNKNOWN');
  assert.equal(ready({...state,active:[a]},{...query,finger:2},experimentalProfile).status,'NOT_READY');
});
test('FPA–T07 back-propagated requirements cannot self-certify',()=>{
  const requirements=preparationRequirements('TR01',[n('a',60,2,1)],2);
  const step={index:1,at:q(1),event:'a',action:'ATTACK',finger:1,key:60,status:'READY'};
  assert.equal(checkPreparation(requirements,[{...step,index:2},{...step,dependsOn:['TR01']}]).status,'UNKNOWN');
  assert.equal(checkPreparation(requirements,[step]).status,'PASS');
  assert.equal(checkPreparation([...requirements,{...requirements[0],key:61}],[step,{...step,key:61}]).status,'FAIL');
});
test('FPA–T08 conditional Beginner checks distinguish alternatives and unevaluated substitution',()=>{
  const tr={TR:'TR03',applicability:'UNKNOWN',policyComparison:'REQUIRED'};
  assert.deepEqual(['PASS','FAIL','UNKNOWN'].map(simpler=>transitionContract(tr,{simpler}).preconditions[1].status),
    ['FAIL','PASS','UNKNOWN']);
  assert.equal(transitionContract({TR:'TR06'}).attack,false);
  assert.equal(transitionContract({TR:'TR06'}).preconditions[0].status,'NOT_EVALUATED');
  assert.equal(transitionContract({TR:'TR05'}).effect,'NEW_ATTACK');
});
test('FPA–T09 contextual library priority, impossibility, superiority and open status',()=>{
  const primary=route('primary',0,{library:{primary:true,status:'PASS',coverage:'a'}});
  const alternative=route('calculated',0);
  assert.equal(decideFpa([primary,alternative]).reason,'DEFAULT_BY_POLICY');
  assert.equal(decideFpa([{...primary,checks:[verification('MUSICAL','FAIL','FE10')]},alternative]).selected,'calculated');
  assert.equal(decideFpa([{...primary,complete:false,library:{...primary.library,status:'UNKNOWN'}},alternative]).openPrimary,true);
  assert.equal(decideFpa([primary,route('better',-1)]).reason,'CONFIRMED_PREFERENCE');
});
test('FPA–T10 competing overlapping library coverages survive local arbitration',()=>{
  const a=n('a',60,0), b=n('b',62,1);
  const segments=[['s1',[1,2]],['s2',[2,3]]].map(([id,fingers])=>
    ({id,ids:['a','b'],kind:'broken-chord',candidates:[{fingers,rank:0,offset:0,provenance:{rowId:id}}]}));
  const choose=libraryPriority({layers:layersFor([a,b]),structures:{broken:segments,arps:[],chords:new Map()},
    blocked:new Map(),*placements(layer,held,blocked,required){yield layer.map(n=>({...n,finger:required.get(n.id)}));},
    *inspect(state,records){return {status:'APPLIED',records,position:{active:records},reasons:[]};}});
  const state={active:[],plan:[],commitments:new Map(),arpEvidence:new Map()};
  const options=choose.competingCoverages(0,state,{structureId:'s1'}).next().value;
  assert.equal(options[0].records[0].finger,2);
  assert.equal(options[0].context.outcome,'LIBRARY_COVERAGE_CONFLICT');
  assert.equal(decideFpa(['s1','s2'].map(id=>route(id,0,{library:{primary:true,status:'PASS',coverage:id}}))).reason,'TECHNICAL_FALLBACK');
});
test('FPA–T11 limited quality window reopens a route after a complete witness',()=>{
  const window=createFpaWindow([{id:'first'},{id:'reserve'}],state=>[{...state,done:true}],state=>state.done);
  const partial=window.step(3);
  assert.equal(partial.status,'INCOMPLETE');
  assert.deepEqual(partial.paths.map(row=>row.id),['first']);
  const complete=window.step(1);
  assert.equal(complete.status,'COMPLETE');
  assert.equal(decideFpa(complete.paths.map(row=>route(row.id,row.id==='reserve'?0:1))).selected,'reserve');
});
test('FPA–T12 matching event count does not close open horizons',()=>{
  const a=route('a',1,{scope:{ids:['a'],held:['a@3'],repeat:['p=1'],target:'b'}});
  for(const scope of [{...a.scope,held:['a@4']},{...a.scope,repeat:['p=2']},{...a.scope,target:'c'}]) {
    assert.equal(compareFpa(a,route('b',2,{scope})).reason,'DIFFERENT_HORIZON');
  }
  assert.equal(compareFpa(a,{...a,complete:false}).reason,'SEARCH_INCOMPLETE');
});
test('FPA–T13 pairwise symmetry and one vote per evidence fact',()=>{
  const a=route('a',0), b=route('b',1);
  assert.equal(compareFpa(a,b).direction,-compareFpa(b,a).direction);
  assert.equal(compareFpa(a,a).status,'COMPARABLE');
  assert.equal(compareFpa(a,{...a,open:true}).status,'INCOMPARABLE');
  const alias={...a.facts[0],criteria:['K06','K07']};
  assert.deepEqual(compareFpa({...a,facts:[...a.facts,alias]},b),compareFpa(a,b));
  const c={id:'b:pair',criteria:['K06'],value:1};
  assert.equal(compareFpa({...a,facts:[...a.facts,c]},{...b,facts:[...b.facts,{...c,value:0}]}).reason,'K_CONFLICT');
});
test('FPA–T14 complete window invariant under order and budget portions',()=>{
  const roots=[{id:'X'},{id:'Y'}];
  const expand=row=>[1,2].map(f=>({id:row.id+f,done:true}));
  const a=createFpaWindow(roots,expand,s=>s.done).step(6);
  const b=createFpaWindow([...roots].reverse(),s=>expand(s).reverse(),s=>s.done);
  assert.equal(b.step(2).status,'INCOMPLETE');
  assert.deepEqual(a,b.step(4));
  assert.deepEqual(a.paths.map(row=>row.id),roots.flatMap(row=>['1','2'].map(f=>row.id+f)));
});
test('FPA–T15 exact archived Happy Birthday probes and joint FE–10',{skip:!process.env.PLAY12_FPA_BACKUP},()=>{
  const doc=loadHappyBirthday(process.env.PLAY12_FPA_BACKUP);
  const automatic=calculateV21(editor,doc.score,doc.manual,{...settings,fpaMode:'partial'});
  assert.equal(automatic.decisionTrace.fpa.hands.R.decision.type,'FPA_QUALITY_REVIEW');
  assert(automatic.decisionTrace.fpa.hands.R.decision.visited>0);
  assert.equal(automatic.decisionTrace.summary.assignedAttacks,128);
  for(const [label,joint,count,path] of [['A',false,117,null],['A',true,128,'4155423211542'],
    ['B',true,128,'4155423211531'],['C',true,128,'4155312311531']]){
    const result=calculateV21(editor,doc.score,doc.manual,{...settings,fpaMode:'partial',diagnosticRequired:diagnosticConstraint(doc,label,joint)});
    const checked=diagnostics(doc,result);
    assert.equal(checked.summary.assignedAttacks,count);
    if(path) assert.equal(checked.path,path);
    assert.deepEqual(checked.conflicts,[]);
    assert(result.decisionTrace.fpa.hands.R);
  }
});
test('FPA–T16 result basis separates FE–19, K advantage and technical fallback',()=>{
  const a=route('a',1,{library:{status:'PASS',primary:true,coverage:'main'}});
  assert.equal(decideFpa([a,route('b',1)]).rule,'FE19_CONTEXTUAL_LIBRARY_PRIORITY');
  assert.equal(decideFpa([a,route('b',0)]).selected,'b');
  const one=route('a',1,{complete:false}), two=route('b',1);
  const chosen=decideFpa([two,one]);
  assert.equal(chosen.reason,'TECHNICAL_FALLBACK');
  assert.equal(chosen.complete,false);
  assert.deepEqual(chosen.alternatives,['b']);
});
