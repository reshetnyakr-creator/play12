import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import editor from '../../editor/core.js';
import {positionAndTransition,searchHand,searchHandSteps} from '../fingering-v2/search.mjs';
import {calculateV21,beginnerTransitions} from './engine.mjs';
import {experimentalProfile} from './profile.mjs';

const attack = (id,key,start,end,lock) => ({
  id,ids:[id],key,hand:'R',part:'P1',voice:'1',start:new editor.Q(start),end:new editor.Q(end),lock
});

test('budget suspension inside a simultaneous layer preserves only complete continuations',()=>{
  const contacts = [attack('a',60,0,2,1),attack('b',64,1,2),attack('c',67,1,2),attack('d',69,2,3)];
  const options = {recoverSearch:true,traceLayers:true,beamWidth:4,maxStates:4};
  const fixed = searchHand(contacts,new Map(),options);
  assert.equal(fixed.search.truncatedAt,1);
  assert.equal(fixed.recovery.completedLayers,2);
  assert.equal(fixed.results.find(r=>r.contact.id==='a').finger,1);
  const chord = fixed.results.filter(r=>['b','c'].includes(r.contact.id));
  assert(chord.every(r=>r.finger!=null&&r.finger!==1));
  assert.equal(new Set(chord.map(r=>r.finger)).size,2);
  assert.equal(fixed.results.at(-1).reasonCode,'UPSTREAM_UNRESOLVED');
  assert(fixed.recovery.events.some(e=>e.type==='BUDGET_PREFIX_SAVED'));

  const suspended = searchHandSteps(contacts,new Map(),options);
  const pause = suspended.next();
  assert.equal(pause.done,false);
  assert.equal(pause.value.type,'BUDGET_SUSPENDED');
  assert.equal(pause.value.checkpoint.assignments.length,2);
  const resumed = suspended.next(1000);
  assert.equal(resumed.done,true);
  assert.equal(resumed.value.recovery.portionsUsed,1);
  const uninterrupted = searchHand(contacts,new Map(),{...options,maxStates:1004});
  assert.deepEqual(resumed.value.results,uninterrupted.results);
  assert.equal(resumed.value.search.visited,uninterrupted.search.visited);
});

test('multiple grants resume inside a pending library proof without recalculating it',()=>{
  const contacts = [attack('a',60,0,1,1),attack('b',64,1,2),attack('c',67,2,3)];
  const template = {rank:0,offset:0,fingers:[1,3,5],provenance:{rowId:'resume-test'}};
  const options = {recoverSearch:true,traceLayers:true,beamWidth:4,maxStates:1,
    structuresFor:()=>({chords:new Map(),arps:[],broken:[{
      id:'broken:test',kind:'broken-chord',ids:['a','b','c'],candidates:[template]
    }]})};
  const paused = searchHandSteps(contacts,new Map(),options);
  const first = paused.next();
  assert.equal(first.done,false);
  assert.equal(first.value.layer,0);
  assert.equal(first.value.evaluationLayer,1);
  assert.equal(first.value.completeContinuations,0);
  assert.equal(first.value.checkpoint,null);
  const second = paused.next(1);
  assert.equal(second.value.evaluationLayer,2);
  assert.equal(second.value.completeContinuations,0);
  const result = paused.next(1);
  assert.equal(result.done,true);
  assert.equal(result.value.search.visited,3);
  assert.equal(result.value.recovery.portionsUsed,2);
  assert.deepEqual(result.value.results.map(row=>row.finger),[1,3,5]);
  assert.equal(result.value.libraryDecisions[0].status,'APPLIED');
});

const corpus = process.env.PLAY12_INTERSTELLAR_XML;
test('Interstellar first blockers recover with beam 16 and retain the complete budget frontier',
  {skip:!corpus&&'Set PLAY12_INTERSTELLAR_XML to the control MusicXML file'},()=>{
    const bytes = readFileSync(corpus);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),
      'a8c4e243f9b62cabf04cfe5d7e19dec020a6b74b4799f1a181066bbf1b98da5d');
    globalThis.DOMParser=createRequire(import.meta.url)(process.env.PLAY12_XML_DOM??'linkedom').DOMParser;
    const score=editor.importXML(bytes.toString(),{'P1:1':'R','P1:2':'L'});
    const options = {beamWidth:16,maxStates:250000};
    const run=calculateV21(editor,score,{},options);
    const left=run.diagnostics.L;
    assert(run.contactAssignments['P1.m77.e9']!=null);
    const phases=left.patternOccurrences.filter(o=>o.key===left.patternOccurrences.find(o=>o.at==='P1.m77.e9').key&&o.phase===0);
    assert.equal(new Set(phases.map(p=>p.signature)).size,1);
    assert(run.diagnostics.R.search.truncatedAt!=null);
    assert(run.diagnostics.R.recovery.events.some(e=>e.type==='BUDGET_PREFIX_SAVED'));
    assert.deepEqual(run.validation.conflicts,[]);

    const resumed=calculateV21(editor,score,{}, {...options,budgetPortions:[250000,250000,250000]});
    const right=resumed.diagnostics.R;
    assert(right.recovery.events.some(e=>e.type==='BUDGET_RESUMED'));
    assert(resumed.contactAssignments['P1.m250.e4']!=null);
    assert(['e0','e1','e2','e3'].every(id=>resumed.contactAssignments['P1.m250.'+id]!=null));
    assert(resumed.contactAssignments['P1.m180.e1']!=null);
    assert(right.decisionLayers.length>run.diagnostics.R.decisionLayers.length);
    assert.deepEqual(resumed.validation.conflicts,[]);
});

function checkRepeat(shape, hand='R') {
  const prior=shape.at(-1);
  const picked={...prior,id:'repeat',start:new editor.Q(1),end:new editor.Q(2)};
  const options={positionContinuity:true,mode:'experimental',handProfile:experimentalProfile,
    evaluateTransition:beginnerTransitions};
  const state={shape,last:prior};
  assert.equal(positionAndTransition(state,[picked],[],[picked],hand,{...options,positionContinuity:false}).fit.reason,
    'ORDER_CHANGE');
  const result=positionAndTransition(state,[picked],[],[picked],hand,options);
  assert.equal(result.fit.status,'UNKNOWN');
  assert.equal(result.fit.continuity,'SAME_KEY_SAME_FINGER');
  assert.equal(result.change,false);
  assert.deepEqual(result.transitions,[]);
  const remap=positionAndTransition(state,[{...picked,finger:3}],[],[picked],hand,options);
  assert.equal(remap.change,true);
}

for (const hand of ['R','L']) test(hand+' repeated mapping retains the group without promoting unknown geometry',()=>{
  const keys=hand==='R'?[57,60,65,69]:[69,65,60,57];
  checkRepeat(keys.map((key,i)=>({...attack('a'+i,key,0,1),hand,finger:[1,4,5,2][i]})),hand);
});

const diagnosis=process.env.PLAY12_DIAGNOSIS_JSON;
test('all 17 diagnosed same-finger states retain position',
  {skip:!diagnosis&&'Set PLAY12_DIAGNOSIS_JSON to the blocker diagnosis'},()=>{
    const report=JSON.parse(readFileSync(diagnosis,'utf8'));
    const states=report.rightHandTrialTrace.filter(row=>row.type==='state'&&row.last[2]===2);
    assert.equal(states.length,17);
    for(const state of states) checkRepeat(state.shape.map(([id,key,finger])=>({...attack(id,key,0,1),finger})));
});

test('FE–10 can revisit a first-occurrence signature after the rolling reserve expires',()=>{
  const contacts=[
    attack('first',60,0,1),
    ...Array.from({length:70},(_,i)=>attack('between'+i,62,i+1,i+2,3)),
    attack('last',60,71,72,2)
  ];
  const options={beamWidth:1,maxStates:5000,traceLayers:true,recoverSearch:true,repeatRecovery:true,
    positionContinuity:true,exactRepeats:true,mode:'experimental',
    structuresFor:()=>({chords:new Map(),arps:[],broken:[]}),
    patternsFor:()=>new Map([[0,{key:'p',phase:0,occurrence:0,count:2}],
      [71,{key:'p',phase:0,occurrence:1,count:2}]])};
  const run=searchHand(contacts,new Map(),options);
  assert(run.recovery.events.some(event=>event.type==='FE10_SIGNATURE_RETURN'));
  assert.equal(run.results[0].finger,2);
  assert.equal(run.results.at(-1).finger,2);
});

const creepBackup=process.env.PLAY12_CREEP_BACKUP;
test('verified Creep source rebuilds the two legacy fermata ties',
  {skip:!creepBackup&&'Set PLAY12_CREEP_BACKUP to the control backup'},()=>{
    globalThis.DOMParser=createRequire(import.meta.url)(process.env.PLAY12_XML_DOM??'linkedom').DOMParser;
    const doc=JSON.parse(readFileSync(creepBackup,'utf8')).documents.find(d=>/Creep/.test(d.title));
    const hash=()=>createHash('sha256').update(JSON.stringify(doc.score)).digest('hex');
    const before=hash();
    const run=calculateV21(editor,doc.score,doc.manual,{sourceMusicXML:doc.source,beamWidth:16,maxStates:250000,
      budgetPortions:[250000,250000,250000]});
    assert.deepEqual(run.decisionTrace.sourceRepair.repairedStarts,['P1.m105.e1','P1.m105.e2']);
    for (const [start,stop] of [['P1.m105.e1','P1.m106.e0'],['P1.m105.e2','P1.m106.e1']]) {
      assert(run.contactAssignments[start]!=null);
      assert.equal(run.assignments[start],run.assignments[stop]);
      assert(run.contacts.find(c=>c.id===start).ids.includes(stop));
    }
    assert.equal(hash(),before);
});

test('the exhausted local reserve exposes another tier without increasing beam width',()=>{
  const contacts=[attack('lead',86,0,1,3),
    ...[57,60,65,69].map((key,i)=>attack('chord'+i,key,1,2)),attack('repeat',69,2,3)];
  const options={beamWidth:16,maxStates:15000,recoverSearch:true,traceLayers:true,
    handProfile:experimentalProfile,evaluateTransition:beginnerTransitions,mode:'experimental',
    exactRepeats:true,patternsFor:()=>new Map([[2,{key:'p',phase:0,occurrence:1,count:2}]]),
    repeatConstraints:new Map([['p#0','2']]),structuresFor:()=>({chords:new Map(),arps:[],broken:[]}),
    rank:c=>[c[0],c[1],c[2],c[3],c[5],c[6],c[8]]};
  const fixed=searchHand(contacts,new Map(),options);
  assert.equal(fixed.results.at(-1).finger,null);
  const expanded=searchHand(contacts,new Map(),{...options,adaptiveReserve:true});
  assert.equal(expanded.results.at(-1).finger,2);
  assert.equal(expanded.recovery.reserveExpansions,1);
  assert(expanded.recovery.extraTierEvaluations>0);
  assert(expanded.recovery.events.filter(e=>e.type==='BEAM_RETURN').every(e=>e.candidates.length<=16));
});
