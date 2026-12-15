import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import editor from '../../editor/core.js';
import {calculateV3,explainAttack} from './engine.mjs';
import {centerUse,connect} from './movement.mjs';
import {lookupChord} from '../fingering-v2/libraries.mjs';

const profile={assessPair:()=> 'NATURAL',assessPose:()=> 'PASS',assessAdaptation:()=> 'PASS',
  assessTransition:()=>({geometry:true,timing:true,marginSeconds:1,continuity:'CONTINUOUS'})};
const score=notes=>({editor:{schema:'play12-editor/1',sharedUnison:true},score:{parts:[{id:'P1',measures:[{events:
  notes.map(([id,key,at,duration,hand='R',voice='1'])=>({id,kind:'note',hand,voice,pitch:{midi:key},
    editor_onset_q:String(at),duration_quarters:String(duration??1),editor_supported:true,method:{finger:null}}))
}]}]}});
const options={beamWidth:16,maxStates:12000,secondsBetween:(a,b)=>Number(b.sub(a)),handProfile:profile};
const run=(notes,extra={},locks={})=>calculateV3(editor,score(notes),locks,{...options,...extra});
const diag=(r,hand='R')=>r.diagnostics[hand];
const map=(r,hand='R')=>diag(r,hand).maps.find(m=>m.id===diag(r,hand).selectedMap);
const trace=(r,id)=>explainAttack(r.decisionTrace,id);
const notes=(pitches,hand='R',offset=0)=>pitches.map((key,i)=>['n'+(offset+i),key,offset+i,1,hand]);
const assigned=(r,pitches)=>pitches.map((_,i)=>r.assignments['n'+i]);

test('T01 complete disjoint ownership, parallel voices included',()=>{
  const r=run([['a',60,0,2],['b',64,0,1,'R','2'],['c',67,1,1,'R','2'],['d',69,3]]);
  const m=map(r);
  assert.deepEqual(m.bricks.flatMap(b=>b.attackIds).sort(),['a','b','c','d']);
  assert.equal(m.bricks.find(b=>b.attackIds.includes('b')).type,'MS13');
});
test('T02 every attack belongs to one position, simultaneous notes share it',()=>{
  const r=run([['a',60,0],['b',64,0],['c',67,0],['d',69,1]]);
  const m=map(r);
  assert.equal(m.ownership.a.positionId,m.ownership.b.positionId);
  assert.deepEqual(m.positions.flatMap(p=>p.attackIds).sort(),['a','b','c','d']);
});
test('T03 shape variation does not move a PM boundary',()=>{
  const r=run(notes([60,62,64,62,60,62]));
  assert.equal(map(r).positions.length,1);
  assert.equal(diag(r).decisionLayers.every(l=>l.positionId===map(r).positions[0].id),true);
});
test('T04 MS and PM boundaries are independent',()=>{
  const r=run([['a',60,0],['b',60,1],['c',62,3],['d',64,4],['e',65,5]]);
  assert(map(r).bricks.length>1);
  assert(map(r).positions.some(p=>new Set(p.attackIds.map(id=>map(r).ownership[id].brickId)).size>1));
  const leaping=run(notes([48,54,63,76]));
  const m=map(leaping);
  assert(m.bricks.some(b=>new Set(b.attackIds.map(id=>m.ownership[id].positionId)).size>1));
});
test('T05 central fingers score frequent keys without banning outer fingers',()=>{
  const r=run(notes([60,60]));
  const pos=map(r).positions[0];
  assert(centerUse(pos,[{key:60,finger:3}])>centerUse(pos,[{key:60,finger:1}]));
  const off=run(notes([60,60]),{comparison:{centralization:false}});
  assert.notEqual(r.assignments.n0,off.assignments.n0);
});
test('T06 a repetition uses one finger',()=>{
  const p=[60,60,60,60];
  const r=run(notes(p));
  assert.equal(map(r).bricks[0].type,'MS01');
  const f=assigned(r,p); assert(f[0]&&new Set(f).size===1);
});
test('T07 adjacent fingers obey direction and turn in both hands',()=>{
  for(const hand of ['R','L'])for(const p of [[60,62,64],[64,62,60],[60,62,64,62],[72,71,69,71]]) {
    const r=run(notes(p,hand));
    const f=assigned(r,p);
    assert(f.every(Boolean));
    for(let i=1;i<p.length;i++)assert.equal(f[i]-f[i-1],Math.sign(p[i]-p[i-1])*(hand==='L'?-1:1));
  }
});
test('T08 exact chord records preserve pitch identity across attack order',()=>{
  for(const p of [[60,64,67],[67,60,64]]) {
    const r=run(notes(p));
    const b=map(r).bricks[0];
    const fingers=Object.fromEntries(p.map((key,i)=>[key,r.assignments['n'+i]]));
    assert.equal(b.type,'MS06');
    assert(lookupChord('R',[60,64,67]).some(t=>JSON.stringify([60,64,67].map(k=>fingers[k]))===JSON.stringify(t.fingers)));
  }
  const repeated=[60,64,67,60,64,67];
  const derived=run(notes(repeated),{}, {n0:2});
  assert(assigned(derived,repeated).every(Boolean));
  assert.deepEqual(assigned(derived,repeated).slice(0,3),assigned(derived,repeated).slice(3));
});
test('T09 continuous arpeggio uses a phased actual template',()=>{
  const p=[60,64,67,72,76,79,84];
  const r=run(notes(p));
  const b=map(r).bricks[0];
  assert.equal(b.type,'MS07');
  assert(b.libraryCandidates.some(c=>JSON.stringify(c.fingers)===JSON.stringify(assigned(r,p))));
  assert(map(r).positions.length>1);
});
test('T10 alternation retains both finger owners',()=>{
  for(const p of [[60,62,60,62],[60,67,60,67]]) {
    const r=run(notes(p));
    assert.equal(map(r).bricks[0].type,'MS08');
    const [a,b,c,d]=assigned(r,p);
    assert(a&&b&&a!==b&&a===c&&b===d);
  }
});
test('T11 directed octaves and simultaneous physical veto',()=>{
  for(const hand of ['R','L']) {
    const events=[['a',60,0,1,hand],['b',72,0,1,hand]];
    const r=run(events);
    assert.deepEqual([r.assignments.a,r.assignments.b],hand==='R'?[1,5]:[5,1]);
    const forbidden=run(events,{handProfile:{...profile,assessPair:()=> 'FORBIDDEN'}});
    assert(forbidden.decisionTrace.summary.assignedAttacks<2);
  }
});
test('T12 MS10, MS11 and MS18 use the existing PM even at an internal boundary',()=>{
  for(const [p,type] of [[[48,60,69],'MS10'],[[60,62,66],'MS11'],[[60],'MS18']]) {
    const r=run(notes(p)),m=map(r);
    assert.equal(m.bricks[0].type,type);
    assert(diag(r).decisionLayers.every(l=>l.attackRefs.every(id=>m.ownership[id].positionId===l.positionId)));
  }
});
test('T13 DFR pre and post carry five addressed states and change actual frontier evidence',()=>{
  const events=notes([60,62,64]);
  const on=run(events),off=run(events,{ablations:{dfr:false}});
  assert.equal(trace(on,'n0').layer.pre.fingers.length,5);
  assert.equal(trace(on,'n0').layer.post.maps.length,5);
  assert.equal(trace(off,'n0').layer.post.maps.length,0);
  const before=trace(on,'n1').layer.pre;
  assert(before.maps.some(row=>row.entries.some(e=>e.zone==='COMFORTABLE'||e.zone==='RELAXED')));
  const selective={...profile,assessPose:({contacts})=>contacts.some(n=>n.id==='n0'&&n.finger===4)?'PASS':'UNKNOWN'};
  const calibrated=run(notes([60,64]),{handProfile:selective,beamWidth:1});
  const without=run(notes([60,64]),{handProfile:selective,beamWidth:1,ablations:{dfr:false}});
  assert.notEqual(calibrated.assignments.n0,without.assignments.n0);
});
test('T14 TC01–05 carry contacts and preserve the PM; connecting is causal',()=>{
  const r=run([['a',60,0,3],['b',67,1,1,'R','2']]);
  const c=trace(r,'b');
  assert.deepEqual(c.layer.priorContacts.map(n=>n.id),['a']);
  assert.equal(c.layer.connection.contracts.length,5);
  assert.notEqual(r.assignments.a,r.assignments.b);
  const events=notes([60,62,64,81]);
  const on=run(events),off=run(events,{ablations:{connections:false}});
  assert(on.diagnostics.R.decisionLayers.some(l=>l.transitions.length));
  assert(off.diagnostics.R.decisionLayers.every(l=>!l.transitions.length));
});
test('T15 repeated phase binding uses the future lock through different continuations',()=>{
  const p=[60,62,64,69,60,62,64,67];
  const r=run(notes(p),{}, {n4:2});
  assert.equal(r.assignments.n4,2);
  assert.deepEqual(p.slice(0,3).map((_,i)=>r.assignments['n'+i]),p.slice(0,3).map((_,i)=>r.assignments['n'+(i+4)]));
});
test('T16 primary library shape remains in the absence of proved improvement',()=>{
  const r=run(notes([60,64,67]));
  const primary=map(r).bricks[0].libraryCandidates.find(c=>c.rank===0);
  assert(primary);
  assert.deepEqual(assigned(r,[60,64,67]),primary.fingers);
});
test('T17 global comparison changes the final route on equal horizons',()=>{
  const p=[60,64,66,67,65];
  const handProfile={...profile,assessPair:({low,high})=>low.finger===2&&high.finger===3&&high.key-low.key>2?
    'PRACTICAL':'NATURAL'};
  const r=run(notes(p),{handProfile});
  assert(diag(r).selection.alternatives.length);
  assert(diag(r).selection.comparisons.some(row=>row.scope?.join('/')==='n0/n4'&&row.direction));
  const off=run(notes(p),{handProfile,ablations:{global:false}});
  assert.equal(diag(off).selection.comparisons.length,0);
  assert.deepEqual(assigned(r,p),[1,2,3,4,3]);
  assert.deepEqual(assigned(off,p),[1,3,4,5,4]);
});
test('T18 an unmeasured pose remains UNKNOWN while notes may be assigned',()=>{
  const r=run([['a',61,0],['b',66,0]],{handProfile:{assessPair:()=> 'UNKNOWN'}});
  assert.equal(trace(r,'a').decision.physical,'UNKNOWN');
  assert.equal(r.decisionTrace.summary.assignedAttacks,2);
});
test('T19 equivalent input ordering yields the same automatic assignments',()=>{
  const events=[['a',60,0],['b',64,0],['c',67,0],['d',62,1]];
  assert.deepEqual(run(events).assignments,run(events.slice().reverse()).assignments);
});
test('T20 stage ablations reach the state search and expose the affected mechanisms',()=>{
  const p=[60,62,64,65,67,69,72,74,76];
  const on=run(notes(p));
  assert(diag(on).maps.length>1);
  assert.equal(diag(run(notes(p),{ablations:{joint:false}})).maps.length,1);
  const withRules=run(notes([60,62,64]),{}, {n0:1,n1:3});
  const without=run(notes([60,62,64]),{ablations:{generators:false}}, {n0:1,n1:3});
  assert(withRules.decisionTrace.summary.assignedAttacks<without.decisionTrace.summary.assignedAttacks);
  assert(diag(on).decisionLayers.some(l=>l.transitions.length));
});

test('PM gates a free transfer independently of the physical verdict',()=>{
  const at=new editor.Q(1);
  const previous={id:'c4',key:60,finger:4,hand:'R',start:new editor.Q(0),end:at};
  const current={id:'e4',key:64,finger:2,hand:'R',start:at,end:new editor.Q(2)};
  const position={id:'PM:A'};
  const state={last:previous,shape:[previous],position};
  for(const [handProfile,expected] of [[profile,'PASS'],[{...profile,assessTransition:undefined},'UNKNOWN']]) {
    const settings={...options,handProfile};
    const kept=connect(state,[],[current],[current],position,false,settings);
    assert.equal(kept.reason,'PM_TRANSFER_REQUIRED');
    const transfer=kept.transitions.find(t=>t.TR==='TR01');
    assert.equal(transfer.applicability,expected);
    assert.equal(transfer.positionCompatibility,'INCOMPATIBLE');
    const moved=connect(state,[],[current],[current],{id:'PM:B'},false,settings);
    assert(moved.motions.some(m=>m.selected?.TR==='TR01'&&m.change));
  }
  // The same-position remap can instead use the ordered TR02 adaptation.
  const adaptFrom={...previous,finger:2};
  const adaptTo={...current,finger:3};
  const adapted=connect({...state,last:adaptFrom,shape:[adaptFrom,{...current,finger:4}]},
    [],[adaptTo],[adaptTo],position,false,options);
  assert(adapted.motions.some(m=>m.selected?.TR==='TR02'&&!m.change));
  assert(adapted.motions.every(m=>m.selected?.TR!=='TR01'));
  const music=run(notes([60,64,67]));
  assert.equal(music.assigned,3);
  assert(diag(music).decisionLayers.every(l=>l.connection.boundary||l.transition?.TR!=='TR01'));
});

test('Happy Birthday keeps all attacks without a free transfer inside a PM', {skip:!process.env.PLAY12_FPA_BACKUP},()=>{
  const {documents}=JSON.parse(readFileSync(process.env.PLAY12_FPA_BACKUP,'utf8'));
  const piece=documents.find(doc=>/happy birthday/i.test(doc.title));
  assert(piece,'Happy Birthday backup required');
  const result=calculateV3(editor,piece.score,piece.manual,{beamWidth:16,maxStates:250000,
    budgetPortions:[250000,250000,250000],sourceHash:piece.sourceHash});
  assert.equal(result.decisionTrace.summary.attacks,128);
  assert.equal(result.decisionTrace.summary.assignedAttacks,128);
  const right=diag(result);
  const opening=right.decisionLayers.slice(0,6);
  assert.equal(new Set(opening.map(l=>l.positionId)).size,1);
  assert.equal(opening[4].selected[0].id,'P1.m1.e2');
  assert(right.mapSearch.some(p=>p.retry?.reason==='PM_TRANSFER_REQUIRED'&&p.retry.missedAfter===0));
  for(const hand of Object.values(result.diagnostics))
    assert(hand.decisionLayers.every(l=>l.connection.boundary||l.transition?.TR!=='TR01'));
});
