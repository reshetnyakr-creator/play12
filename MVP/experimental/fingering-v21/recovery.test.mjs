import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import editor from '../../editor/core.js';
import {searchHand,searchHandSteps} from '../fingering-v2/search.mjs';
import {calculateV21} from './engine.mjs';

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
    assert(left.recovery.events.some(e=>e.type==='BEAM_RETURN'&&e.layer===150&&e.restoreLayer===149));
    assert(run.contactAssignments['P1.m77.e9']!=null);
    const phases=left.patternOccurrences.filter(o=>o.key===left.patternOccurrences.find(o=>o.at==='P1.m77.e9').key&&o.phase===0);
    assert.equal(new Set(phases.map(p=>p.signature)).size,1);
    assert.equal(run.diagnostics.R.search.truncatedAt,903);
    assert(run.contactAssignments['P1.m179.e2']!=null);
    assert.equal(run.unassignedReasons['P1.m180.e1'],'UPSTREAM_UNRESOLVED');
    const saved=run.diagnostics.R.recovery.events.find(e=>e.type==='BUDGET_PREFIX_SAVED');
    assert.equal(saved.completeContinuations,17);
    assert.deepEqual(run.validation.conflicts,[]);

    const resumed=calculateV21(editor,score,{}, {...options,budgetPortions:[250000]});
    const right=resumed.diagnostics.R;
    assert(right.recovery.events.some(e=>e.type==='BUDGET_RESUMED'&&e.layer===903));
    assert(resumed.contactAssignments['P1.m180.e1']!=null);
    assert(right.decisionLayers.length>run.diagnostics.R.decisionLayers.length);
    assert.deepEqual(resumed.validation.conflicts,[]);
});
