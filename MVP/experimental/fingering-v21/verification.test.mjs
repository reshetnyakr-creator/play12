import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {calculateV21, beginnerTransitions} from './engine.mjs';
import {calculateExperimental,normalize} from '../fingering-v2/adapter.mjs';
import {fingerPotential,experimentalProfile} from './profile.mjs';
import {recognize} from './recognition.mjs';
import {layersFor} from '../fingering-v2/structures.mjs';
import fixtures from './fixtures.json' with {type:'json'};

const baseline=process.env.FE21_BASELINE==='1';
function input(f) {
  const events=f.keys.flatMap((layer,i)=>(Array.isArray(layer)?layer:[layer]).map((midi,j)=>{
    const id='n'+i+(Array.isArray(layer)?'.'+j:'');
    return {id,kind:'note',hand:'R',voice:'1',pitch:{midi},editor_onset_q:String(f.times?.[i]??i),
      duration_quarters:'1',editor_supported:true,method:{finger:null},...f.overrides?.[id]};
  }));
  return {editor:{schema:'play12-editor/1',sharedUnison:true},
    score:{parts:[{id:'P1',measures:[{events}]}]}};
}
const pose=(f,key,id='a')=>({contact:{id,key,finger:f,hand:'R'},change:true,reach:[key]});

for(const f of fixtures.architecture)test(f.id+' '+f.check,t=>{
  const score=input(f);
  const run=(baseline?calculateExperimental:calculateV21)(editor,score,f.locks,{maxStates:f.budget});
  const hand=run.diagnostics.R;
  const found=recognize(layersFor(normalize(editor,score,f.locks).normalized)).motorCandidates;
  if(f.ms&&!baseline) assert(found.some(c=>c.classId===f.ms),f.ms);
  if(!baseline) {
    for(const d of Object.values(run.decisionTrace.decisions)) {
      if(d.stateRef) assert(run.decisionTrace.states.some(s=>s.id===d.stateRef));
      assert(d.motorCandidates.every(id=>run.decisionTrace.motorCandidates[id]));
    }
  }
  switch(f.check) {
    case 'oneGroup': assert.equal(hand.groups.length,1);break;
    case 'multipleGroups': assert(hand.groups.length>1);break;
    case 'multipleMS':
      if(baseline)return t.skip('NOT_IMPLEMENTED: class registry');
      assert(found.some(x=>x.classId==='MS02'));assert.equal(hand.groups.length,1);break;
    case 'libraryThumb': {
      if(baseline)return t.skip('BLOCKED: new policy fixture');
      const scaled=calculateV21(editor,score,{}, {scaleTemplates:[
        {id:'test-c-major',hand:'R',pitches:f.keys,fingers:[1,2,3,1,2,3,4,5]}]});
      assert(scaled.diagnostics.R.libraryDecisions.some(d=>d.provenance.source==='SUPPLIED_TEST_TEMPLATE'&&d.status==='APPLIED'));
      const adapted=beginnerTransitions(pose(3,64),pose(1,65,'b'),[],{seconds:1},{library:true,
        assessTransition:()=>({timing:true,geometry:true})});
      assert.equal(adapted.find(x=>x.TR==='TR03').applicability,'PASS');
      assert.equal(beginnerTransitions(pose(3,64),pose(2,65,'b'),[],{seconds:1},
        {library:true}).find(x=>x.TR==='TR03').applicability,'FAIL');break;
    }
    case 'library': {
      const library=hand.libraryDecisions.find(x=>x.provenance&&['APPLIED','CONTEXTUALLY_SUPERSEDED'].includes(x.status));
      assert(library);
      if (library.status==='CONTEXTUALLY_SUPERSEDED') {
        const contest=hand.decisionLayers.find(layer=>layer.contextualLibrary?.primaryCandidate===library.candidateId)?.contextualLibrary;
        assert.equal(contest.outcome,'CONTEXTUAL_ALTERNATIVE');
        assert.equal(contest.selected.witness.dominates,true);
      }
      break;
    }
    case 'sameFinger': assert.equal(new Set(Object.values(run.assignments)).size,1);break;
    case 'repeatTransfer': {
      if(baseline)return t.skip('BLOCKED: requires supplied timing and preparation evidence');
      const ts=beginnerTransitions(pose(3,60),pose(1,60,'b'),[],{seconds:1},
        {assessTransition:()=>({timing:true,geometry:true,prepares:true,simplifies:true})});
      assert.equal(ts.find(x=>x.TR==='TR05').applicability,'PASS');
      assert(!hand.transitions.some(x=>x.selected.TR==='TR05'));break;
    }
    case 'deferredSubstitution':
      assert.equal(run.assignments.n0,null);assert.equal(run.unassignedReasons.n0,'UNSUPPORTED_TR');break;
    case 'held':
      assert.equal(run.assignments.n0,1);
      assert(Object.entries(run.assignments).every(([id,finger])=>id==='n0'||finger!==1));break;
    case 'borderline':
      if(baseline)return t.skip('NOT_IMPLEMENTED: certainty contract');
      assert(found.some(x=>x.classId==='MS07'&&x.certainty==='BORDERLINE'));break;
    case 'boundary':
      assert.equal(Object.keys(run.assignments).length,5);
      if(!baseline)assert.equal(Object.keys(run.decisionTrace.attacks).length,5);break;
    case 'repeatEquality': assert.deepEqual(['n0','n1','n2'].map(id=>run.assignments[id]),
      ['n4','n5','n6'].map(id=>run.assignments[id]));break;
    case 'lockedLibrary': assert.equal(run.assignments['n0.1'],2);break;
    case 'lockConflict': assert(run.assigned<2);break;
    case 'gap':
      if(baseline)return t.skip('NOT_IMPLEMENTED: MS02 recognizer');
      assert.equal(found.filter(x=>x.classId==='MS02').length,2);break;
    case 'budget': assert.equal(run.search_status,'budget_exhausted');break;
  }
});

for(const f of fixtures.potential)test(f.id+' '+f.check,t=>{
  if(baseline)return t.skip('NOT_IMPLEMENTED: Finger Potential');
  const held=f.held.map(([key,finger],i)=>({id:'c'+i,key,finger,end:3}));
  const hand=f.hand??'R';
  const profile=f.check==='forbidden'?{assessPair:()=> 'FORBIDDEN'}:experimentalProfile;
  const result=fingerPotential(hand,held,profile);
  const zone=(finger,key)=>Object.entries(result[finger-1].zones).find(([,keys])=>keys.includes(key))?.[0];
  switch(f.check) {
    case 'fullKeyboard': assert.equal(result[0].zones.unknown.length,88);break;
    case 'busy': assert.equal(result[0].status,'ACTIVE');assert.equal(result[0].releaseQ,'3');break;
    case 'namedTargets':
      for(const [f,k] of [[2,61],[2,62],[2,63],[4,65],[4,66],[4,67],[4,68],[5,65],[5,66],[5,67],[5,68]])assert(zone(f,k));break;
    case 'release': assert.equal(zone(1,62),'blocked');assert(fingerPotential(hand,[])[0].zones.unknown.includes(62));break;
    case 'mixedKeys': assert.equal(zone(2,61),'unknown');assert.notEqual(zone(2,62),'blocked');break;
    case 'comfortable': assert(['comfortable','natural'].includes(zone(...f.target)));break;
    case 'practical': assert.equal(zone(...f.target),'practical');break;
    case 'forbidden': case 'occupied': assert.equal(zone(...f.target),'blocked');break;
    case 'retained': assert.equal(result[0].contactId,'c0');break;
    case 'mirrorUnknown': assert.equal(zone(2,62),'unknown');break;
    case 'unknown': assert(result.every(x=>x.zones.blocked.length===0));break;
  }
});

test('small exhaustive traversal agrees with the unpruned beam',t=>{
  if(baseline)return t.skip('NOT_IMPLEMENTED: v2.1 oracle');
  const score=input({keys:[60,62,64]});
  const a=calculateV21(editor,score,{}, {exhaustive:true});
  const b=calculateV21(editor,score,{}, {beamWidth:128});
  assert.deepEqual(a.assignments,b.assignments);
  assert.deepEqual(b.assignments,calculateV21(editor,score,{}, {beamWidth:128}).assignments);
});

test('all 14 class IDs have a recognizable control, not full subtype coverage',t=>{
  if(baseline)return t.skip('NOT_IMPLEMENTED: class registry');
  const examples={
    MS01:[60,60],MS02:[60,62,64],MS03:[64,62,60],MS04:[60,62,64,62],
    MS05:[[60,64,67]],MS06:[60,64,67,60],MS07:[60,64,67,72,76],
    MS08:[60,62,60,62],MS09:[60,64,62,62,66,64,64,68,66],
    MS10:[60,69,65,71],MS11:[60,62],MS13:[[60,67]],
    MS14:[[60,72]],MS18:[60]};
  for(const [id,keys] of Object.entries(examples)) {
    const score=input({keys});
    assert(recognize(layersFor(normalize(editor,score).normalized)).motorCandidates.some(c=>c.classId===id),id);
  }
});
test('opposing manual locks on exact repeats never produce an unequal complete signature',t=>{
  if(baseline)return t.skip('NOT_IMPLEMENTED: FE10 obligations');
  const score=input({keys:[60,62,64,66,60,62,64]});
  const run=calculateV21(editor,score,{n0:1,n4:2});
  assert.notEqual(run.search_status,'complete');
  assert.equal(Object.values(run.assignments).includes(1),true);
  assert.notEqual(run.assignments.n4,1);
});
