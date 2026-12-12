import test from 'node:test';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import {calculateV21} from './engine.mjs';
import {criteriaIds,compareRouteEvidence,pickFpaRoute} from '../fingering-v2/fpa-choice.mjs';

function score(notes) {
  return {editor:{schema:'play12-editor/1',sharedUnison:true},score:{parts:[{id:'P1',measures:[{
    events:notes.map(([id,key,at,duration])=>({id,kind:'note',hand:'R',voice:'1',pitch:{midi:key},
      editor_onset_q:String(at),duration_quarters:String(duration??1),editor_supported:true,method:{finger:null}}))
  }]}]}};
}
const movementProfile={
  assessPair:()=> 'NATURAL',assessPose:()=> 'PASS',
  assessTransition:()=>({geometry:true,timing:true,marginSeconds:1,continuity:'CONTINUOUS'})
};
const run=(events,extra={})=>calculateV21(editor,score(events),{},{
  beamWidth:32,maxStates:12000,secondsBetween:(a,b)=>Number(b.sub(a)),handProfile:movementProfile,...extra
});

test('comparison: independent K01–K09 proofs and mirrored directions',()=>{
  for(const criterion of criteriaIds) {
    const left={id:1,coverage:1,locks:0,scope:['a'],facts:[{id:'verified:'+criterion,criteria:[criterion],source:'fixture',value:0}]};
    const right={...left,id:0,facts:[{...left.facts[0],value:1}]};
    assert.equal(compareRouteEvidence(left,right).criteria[criterion].status,'BETTER');
    assert.equal(compareRouteEvidence(right,left).criteria[criterion].status,'WORSE');
    assert.equal(pickFpaRoute([right,left]).selected,1);
    assert.equal(pickFpaRoute([right,left],{compare:false}).selected,0);
  }
});
test('comparison: a repeated fact is not a second vote and scope must match',()=>{
  const a={id:0,scope:['a'],facts:[{id:'g',criteria:['K06','K07'],source:'READY',value:0}]};
  const b={...a,id:1,facts:[{...a.facts[0],value:1}]};
  const c=compareRouteEvidence(a,b);
  assert.equal(c.direction,1);
  assert.deepEqual(compareRouteEvidence({...a,facts:[...a.facts,...a.facts]},b),c);
  assert.equal(compareRouteEvidence(a,{...b,scope:['different']}).status,'INCOMPARABLE');
});
test('automatic: DFR changes the generated movement effects',()=>{
  const events=[['a',60,0],['b',64,1],['c',67,2]];
  const handProfile={...movementProfile,assessPair:({low,high})=>
    low.key===60&&high.key===64&&low.finger===high.finger-1?'FORBIDDEN':'NATURAL'};
  const diagnosticRoutes={effect:{a:1,b:2}};
  const normal=run(events,{handProfile,diagnosticRoutes});
  const disabled=run(events,{handProfile,diagnosticRoutes,fpaAblations:{dfr:false}});
  const states=r=>r.decisionTrace.hands.R.decisionLayers.map(l=>l.fpa?.early).filter(Boolean);
  assert(states(normal).some(row=>row.length));
  assert.equal(states(disabled).length,0);
  assert(normal.decisionTrace.fpa.hands.R.stats.effects.RELEASE_LANDMARKS>0);
  assert.equal(disabled.decisionTrace.fpa.hands.R.stats.effects.RELEASE_LANDMARKS,undefined);
  const audit=normal.diagnostics.R.routeAudit.effect.events.filter(e=>e.stage==='FPA_EFFECT');
  assert(audit.some(e=>e.detail.effect==='RELEASE_LANDMARKS'));
  assert(audit.some(e=>e.detail.effect==='TR01'));
});
test('automatic: BEGINNER TR04 never supplies a silent contact transfer',()=>{
  const r=run([['root',60,0,3],['upper',65,1],['further',67,2]]);
  assert(!r.decisionTrace.hands.R.substitutions?.length);
  assert(!r.decisionTrace.hands.R.transitions.some(t=>t.selected.TR==='TR04'));
  assert.equal(r.decisionTrace.summary.assignedAttacks,3);
});

const triad=[['b',60,0],['c',62,1],['d',64,2]];
const scale=(fingers=[1,2,3])=>[{id:'primary',hand:'R',pitches:[60,62,64],fingers}];
const hand=r=>r.decisionTrace.hands.R;
const verdict=r=>r.decisionTrace.fpa.hands.R.decision;
const assignments=r=>Object.values(r.assignments);

test('automatic: K06 prepares a future library entry with a different previous fingering',()=>{
  const events=[['a',54,0],...triad.map(([id,key,at])=>[id,key,at+1])];
  const parameters={scaleTemplates:scale([3,4,5]),handProfile:{...movementProfile,
    assessPreparation:({from})=>from[0].finger===2?
      {status:'PASS',geometry:true,timing:true,action:'RETAIN'}:{status:'FAIL'}}};
  const active=run(events,parameters);
  const disabled=run(events,{...parameters,fpaAblations:{preparation:false}});
  assert.deepEqual(assignments(active),[2,3,4,5]);
  assert.deepEqual(assignments(disabled),[1,3,4,5]);
  assert.equal(hand(active).decisionLayers[1].fpa.prepared.status,'PASS');
  assert.equal(hand(active).decisionLayers[1].fpa.prepared.event,'b');
  assert.equal(hand(disabled).decisionLayers[1].fpa.prepared,null);
});
test('automatic: FE-19 retains a comparable template; K01 can supersede it',()=>{
  const opts={scaleTemplates:scale()};
  const equal=run(triad,opts);
  assert.deepEqual(assignments(equal),[1,2,3]);
  assert.equal(verdict(equal).reason,'DEFAULT_BY_POLICY');
  const tailored={...opts,handProfile:{...movementProfile,assessPair:({low,high})=>
    low.key===60&&high.key===62&&low.finger===1&&high.finger===2?'PRACTICAL':'NATURAL'}};
  const active=run(triad,tailored);
  assert.notDeepEqual(assignments(active),[1,2,3]);
  assert(verdict(active).comparisons.some(c=>c.direction&&['BETTER','WORSE'].includes(c.criteria.K01.status)));
  assert(verdict(active).supersededTemplates.some(t=>t.templates.some(([id,variant])=>variant==='scale:primary')));
  assert.deepEqual(assignments(run(triad,{...tailored,fpaAblations:{comparator:false}})),[1,2,3]);
});
test('automatic: K02 rejects a needless finger relocation at equal modelled comfort',()=>{
  const options={scaleTemplates:scale([1,1,2])};
  const active=run(triad,options), disabled=run(triad,{...options,fpaAblations:{comparator:false}});
  assert.deepEqual(assignments(active),[1,2,3]);
  assert.deepEqual(assignments(disabled),[1,1,2]);
  assert(verdict(active).comparisons.some(c=>c.direction&&['BETTER','WORSE'].includes(c.criteria.K02.status)));
});
test('automatic: a later FE-10 obligation can displace a locally applicable scale',()=>{
  const events=[...triad,...triad.map(([name,key,at],i)=>['next'+i,key,at+4])];
  const r=calculateV21(editor,score(events),{next0:2},{beamWidth:32,maxStates:12000,scaleTemplates:scale(),
    secondsBetween:(a,b)=>Number(b.sub(a)),handProfile:movementProfile});
  assert.deepEqual(assignments(r),[2,3,4,2,3,4]);
  assert(hand(r).libraryDecisions.some(d=>d.reasons.some(reason=>reason.code==='FE10_CONFLICT'||reason.code==='LOCK_CONFLICT')));
  assert.equal(r.decisionTrace.summary.assignedAttacks,6);
});
const linkage={...movementProfile,assessTransition:({to})=>({geometry:true,timing:true,marginSeconds:1,
  continuity:to.contact.id!=='b'||to.contact.finger===3?'CONTINUOUS':'RECONFIGURED'})};
const scoped=(events,options)=>calculateV21(editor,score(events),{a:1},{maxStates:12000,
  secondsBetween:(a,b)=>Number(b.sub(a)),handProfile:linkage,...options});
test('automatic: verified K07 continuity changes the selected route',()=>{
  const events=[['a',60,0],['b',58,1]];
  const active=scoped(events,{beamWidth:32}), disabled=scoped(events,{beamWidth:32,fpaAblations:{comparator:false}});
  assert.equal(active.assignments.b,3);
  assert.equal(disabled.assignments.b,2);
  assert(verdict(active).comparisons.some(c=>c.direction&&['BETTER','WORSE'].includes(c.criteria.K07.status)));
});
for(const length of [0,260])test('automatic: full-route quality reserve recovers a better prefix, padding '+length,()=>{
  const events=[...Array.from({length},(_,i)=>['prefix'+i,60,i*2]),
    ['a',60,length*2],['b',58,length*2+1],['c',58,length*2+2]];
  const active=scoped(events,{beamWidth:1}), disabled=scoped(events,{beamWidth:1,fpaAblations:{recovery:false}});
  assert.equal(disabled.assignments.b,2);
  assert.equal(active.assignments.b,3);
  assert.equal(verdict(active).qualityReview.selected,'RESTORED');
  assert(verdict(active).qualityReview.searched.some(r=>r.status==='COMPLETE_CONTINUATION'));
  assert.equal(active.decisionTrace.summary.assignedAttacks,events.length);
});
test('automatic: TR06 transfers owner and allows the next attack without a new one',()=>{
  const events=[['hold',60,0,3],['goal',55,1]];
  const profile={...movementProfile,assessPair:({low,high})=>
    low.key!==55||low.finger===1&&high.finger===2?'NATURAL':'FORBIDDEN',
    assessSubstitution:({finger})=>({continuity:true,geometry:finger===2,timing:true,necessaryShift:true})};
  const trial=options=>calculateV21(editor,score(events),{hold:1},{beamWidth:32,maxStates:12000,
    secondsBetween:(a,b)=>Number(b.sub(a)),handProfile:profile,...options});
  const active=trial({}), disabled=trial({fpaAblations:{substitution:false}});
  assert.deepEqual(assignments(active),[1,1]);
  assert.deepEqual(assignments(disabled),[1,null]);
  assert.equal(active.decisionTrace.summary.attacks,2);
  assert.deepEqual(hand(active).substitutions.map(x=>[x.contact,x.from,x.to,x.attack,x.status]),[['hold',1,2,false,'PASS']]);
  assert.deepEqual(active.validation.conflicts,[]);
  const open=trial({handProfile:{...profile,assessSubstitution:undefined}});
  assert.equal(open.assignments.goal,null);
  assert(hand(open).fpa.transferChecks.flatMap(([,checks])=>checks).some(event=>event.status==='UNKNOWN'));
});
