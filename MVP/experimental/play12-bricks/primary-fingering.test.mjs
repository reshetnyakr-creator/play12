import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeBrickStructures} from './structures.mjs';
import {libraryReferences} from './library-references.mjs';
import {analyzeBrickTransitions} from './transitions.mjs';
import {beginnerTransitionMap,crossLibrary,substitutionRows} from './beginner-transitions.mjs';
import {primaryLibrary} from './primary-library.mjs';
import {makePrimaryGeometry,controlRightSequentialAccess,sequentialFrameDisplay} from './primary-geometry.mjs';
import {assignPrimaryFingering,auditPrimaryFingering} from './primary-fingering.mjs';

const library=primaryLibrary();
const model={reach:(c,n,f)=>c==null?null:'GREEN',pose:()=>({ok:true,zone:'GREEN'})};
const reject=(key,finger)=>({...model,reach:(c,n,f)=>n===key&&f===finger?null:model.reach(c,n,f)});
function setup(items,{hand='R',cuts=[],centers,physical=model,chosen,lib=library,rules}={}){
  let id=0;
  const groups=items.map((keys,t)=>({t,att:[keys].flat().map(entry=>({
    id:++id,p:entry.key??entry,e:t+(entry.duration??1),voice:entry.voice??'1'
  }))}));
  const edges=[0,...cuts,groups.length];
  const bricks=edges.slice(1).map((e,i)=>({id:'B'+i,c:centers?.[i]??64,start:edges[i],end:e-1}));
  const input={groups,hand,routes:[{id:'r',bricks}]};
  const ms=recognizeBrickStructures(input,libraryReferences());
  if(chosen){
    const route=ms.routes[0];
    route.defaultPartition=chosen.map(([type,start,end])=>{
      const candidate=Object.values(route.candidates).find(c=>c.type===type&&c.startGroup===start&&c.endGroup===end);
      assert(candidate,'Missing fixture structure '+[type,start,end]);
      return candidate.id;
    });
  }
  const preliminary=analyzeBrickTransitions({hand,groups:ms.groups,routes:ms.routes,
    frame:{outer:[-15,15],reachableOffsets:Array.from({length:31},(_,i)=>i-15)}});
  const transitions=beginnerTransitionMap(preliminary);
  const settings={ms,transitions,physical,library:lib,rules};
  const primary=assignPrimaryFingering(settings);
  const before=JSON.stringify(primary);
  const audit=auditPrimaryFingering({...settings,primary:Object.freeze(primary)});
  assert.equal(JSON.stringify(primary),before);
  return {primary,audit,transitions,settings,preliminary};
}
const fingers=r=>r.primary.attacks.map(n=>n.finger);

test('MS05 tries actual primary chord, actual alternative and physical fallback; over five is special',()=>{
  const normal=setup([[60,63,67]]);
  assert.equal(normal.primary.attacks[0].source,'CHORD_LIBRARY');
  const actual=Object.values(library.chords).find(e=>e.length>1&&e[0].fingers[1]!==e[1].fingers[1]&&e[0].provenance.rowId);
  assert(actual);
  const [key]=Object.entries(library.chords).find(([,value])=>value===actual);
  const [hand,root,...d]=key.split(':');
  const keys=d.map(x=>60+Number(root)+Number(x));
  const alternate=setup([keys],{hand,physical:reject(keys[1],actual[0].fingers[1])});
  assert.equal(alternate.primary.attacks[0].source,'CHORD_LIBRARY');
  assert.equal(alternate.primary.decisions[0].rule,'FIRST_APPLICABLE_LIBRARY_ALTERNATIVE');
  assert.equal(setup([[60,61,62]]).primary.attacks[0].source,'INDIVIDUAL_CHORD');
  assert(setup([[60,61,62,63,64,65]]).primary.attacks.every(n=>n.kind==='SPECIAL_EXECUTION'));
});

test('MS11 uses only the beginner octave pair for both hands; MS10 library and fallback',()=>{
  assert.deepEqual(fingers(setup([[60,72]])),[1,5]);
  assert.deepEqual(fingers(setup([[60,72]],{hand:'L'})),[5,1]);
  assert.deepEqual(fingers(setup([[60,72]],{physical:reject(60,1)})),[null,null]);
  assert.equal(setup([[60,64]]).primary.attacks[0].source,'DOUBLE_LIBRARY');
  assert.equal(setup([[60,64]],{physical:reject(64,3)}).primary.attacks[0].source,'INDIVIDUAL_DOUBLE');
});

test('MS02 MS03 and MS04 use whole neighboring-finger sequences and nested MS01 inherits',()=>{
  const up=setup([60,62,62,64],{chosen:[['MS02',0,3]]});
  assert.deepEqual(fingers(up),[1,2,2,3]);
  assert.deepEqual(fingers(setup([64,62,60],{chosen:[['MS03',0,2]]})),[3,2,1]);
  assert.deepEqual(fingers(setup([60,62,64,62],{chosen:[['MS04',0,3]]})),[1,2,3,2]);
  assert.deepEqual(fingers(setup([60,62,64],{hand:'L',chosen:[['MS02',0,2]]})),[3,2,1]);
  const candidate={hand:'R',pitches:[60,62,64],fingers:[2,3,4],rank:0};
  assert.deepEqual(fingers(setup(candidate.pitches,{chosen:[['MS02',0,2]],lib:{...library,scales:[candidate]}})),candidate.fingers);
});

test('MS07 can cross bricks by actual arp library above two semitones; MS06 retains the same key finger',()=>{
  const result=setup([60,64,67,72,76,79,84],{cuts:[3,5],centers:[64,76,82],chosen:[['MS07',0,6]]});
  assert(result.primary.attacks.every(n=>n.source==='ARPEGGIO_LIBRARY'));
  assert.equal(result.audit.boundaryChecks[0].selected,'MS07_LIBRARY_TRANSITION');
  assert.deepEqual(fingers(setup([60,64,67,64,60],{chosen:[['MS06',0,4]]})),[1,3,5,3,1]);
});

test('MS08 keeps its two key fingers and MS09 MS01 MS12 retain complete trace and chronology',()=>{
  const alt=setup([60,62,60,62],{chosen:[['MS08',0,3]]});
  assert.deepEqual(fingers(alt),[2,3,2,3]);
  const mixed=setup([60,65,60,60,69],{chosen:[['MS09',0,1],['MS01',2,3],['MS12',4,4]]});
  assert(mixed.primary.attacks.every(n=>n.finger!=null));
  assert.equal(mixed.primary.attacks[2].finger,mixed.primary.attacks[3].finger);
  assert.deepEqual(mixed.primary.decisions[0].filters.map(f=>f.name),['F01','F02','F03','F04']);
  assert(mixed.primary.decisions[0].preferences.some(x=>x.criterion==='GREEN_BEFORE_YELLOW'));
});

test('an earlier chord survives F02 conflict in a later isolated voice; read-only audit flags corruption',()=>{
  const only=(center,key,finger)=>key===65&&finger!==3?null:'GREEN';
  const result=setup([[{key:60,duration:3},{key:64,duration:3},{key:67,duration:3}],{key:65,voice:'2'}],
    {physical:{...model,reach:only}});
  assert.deepEqual(fingers(result),[1,3,5,null]);
  const d=result.primary.decisions.at(-1);
  assert.equal(d.attempts.find(a=>a.p.evidence.finger===3).check.filter,'F02');
  const altered=structuredClone(result.primary);
  altered.attacks[3].finger=3;
  const before=JSON.stringify(altered);
  assert(auditPrimaryFingering({...result.settings,primary:altered}).findings.some(x=>x.category==='PHYSICAL'));
  assert.equal(JSON.stringify(altered),before);
});

test('TR01 keeps arbitrary distances; TR02/TR03 are closed, mirrored and 1–2; TR04 requires a held key',()=>{
  assert(crossLibrary('TR02','R',60,62).some(r=>String(r.fingers)==='3,1'));
  assert(crossLibrary('TR03','R',62,60).some(r=>String(r.fingers)==='1,3'));
  assert(crossLibrary('TR02','L',62,60).some(r=>String(r.fingers)==='3,1'));
  assert(crossLibrary('TR03','L',60,62).some(r=>String(r.fingers)==='1,3'));
  assert.deepEqual(crossLibrary('TR02','R',60,63),[]);
  assert.deepEqual(crossLibrary('TR02','R',60,61),[]);
  const jump=setup([60,65],{cuts:[1],centers:[60,65]});
  assert.equal(jump.audit.boundaryChecks[0].selected,'TR01');
  const held=setup([{key:60,duration:2},62],{cuts:[1],centers:[60,62]});
  assert(held.transitions.routes[0].boundaries[0].mechanisms.TR04.library.length===substitutionRows.length);
  assert.equal(held.transitions.routes[0].boundaries[0].mechanisms.TR04.status,'POTENTIAL');
  assert.notEqual(jump.transitions.routes[0].boundaries[0].mechanisms.TR04.status,'POTENTIAL');
});

test('actual profile detects spans, preserves yellow and requires a common center offset',()=>{
  const p={green:[-4,4],yellow:[-7,5],pairs:Object.fromEntries(
    ['12','13','14','15','23','24','25','34','35','45'].map(x=>[x,[1,2,4,7]]))};
  const physics=makePrimaryGeometry(p,'R');
  assert.equal(physics.reach(64,60,2),'GREEN');
  assert.equal(physics.reach(64,58,2),'YELLOW');
  const impossible=physics.pose(64,[{key:57,finger:1},{key:68,finger:5}]);
  assert.equal(impossible.reasons[0].actual,11);
  assert.deepEqual(impossible.reasons[0].allowed,[1,7]);
});

const measuredRightNeutralProfile={
  hand:'right', name:'Контрольный индивидуальный профиль',
  green:[-5,4],yellow:[-7,5],pairs:{
    12:[2,2,9,11],13:[2,2,11,12],14:[2,2,14,14],15:[2,5,12,14],23:[2,2,4,5],
    24:[2,4,5,7],25:[4,5,9,9],34:[2,2,4,5],35:[2,4,7,7],45:[2,2,2,4]
  }
};

test('§6 control RH neutral key is green for 2–3–4 and changes no other key or joint pose',()=>{
  const profile=measuredRightNeutralProfile;
  const approved=controlRightSequentialAccess(profile);
  const before=makePrimaryGeometry(profile,'R');
  const after=makePrimaryGeometry(approved,'R');
  const zone=(model,offset)=>[1,2,3,4,5].map(f=>model.reach(64,64+offset,f));
  assert.deepEqual(zone(before,0),[null,null,'GREEN',null,null]);
  assert.deepEqual(zone(after,0),[null,'GREEN','GREEN','GREEN',null]);
  for(let offset=-12;offset<=12;offset++)if(offset!==0)assert.deepEqual(zone(after,offset),zone(before,offset));
  for(let low=57;low<=69;low++)for(let high=low+1;high<=69;high++)
    for(let f=1;f<=5;f++)for(let g=1;g<=5;g++){
      const pose=[{key:low,finger:f},{key:high,finger:g}];
      assert.deepEqual(after.pose(64,pose),before.pose(64,pose));
    }
  assert.deepEqual(zone(makePrimaryGeometry({...profile},'R'),0),zone(before,0));
  assert.deepEqual(zone(makePrimaryGeometry(approved,'L'),0),zone(makePrimaryGeometry(profile,'L'),0));
  const rows=[{n:-1,g:[1,2,3],y:[]},{n:0,g:[3],y:[]},{n:1,g:[3,4],y:[]}];
  assert.deepEqual(sequentialFrameDisplay(approved,rows),[rows[0],{n:0,g:[2,3,4],y:[]},rows[2]]);
  assert.equal(sequentialFrameDisplay({...profile},rows),rows);
});

test('neutral 2 and 4 pass full F01–F04 with idle third finger; held third finger still blocks at F03',()=>{
  const profile=controlRightSequentialAccess(measuredRightNeutralProfile);
  const physical=makePrimaryGeometry(profile,'R');
  const solo=setup([64],{physical,centers:[64]});
  const checks=solo.primary.decisions[0].attempts;
  for(const finger of [2,3,4]){
    const trial=checks.find(x=>x.p.evidence.finger===finger);
    assert(trial.check.ok);
    assert.equal(trial.check.poses[0].evidence,'CONTROL_RIGHT_SEQUENTIAL_NEUTRAL_§6');
  }
  assert.equal(solo.audit.summary.byZone.GREEN,1);
  const held=setup([{key:65,duration:2},64],{
    cuts:[1],centers:[64,64],physical:{...physical,reach:(center,key,finger)=>
      key===65&&finger!==3?null:physical.reach(center,key,finger)}
  });
  assert.equal(held.primary.attacks[0].finger,3);
  const blocked=held.primary.decisions[1].attempts.find(x=>x.p.evidence.finger===2);
  assert.equal(blocked.check.filter,'F03');
  assert(blocked.check.reasons.some(r=>r.code==='PRACTICAL_PAIR_SPAN'));
  assert.equal(held.audit.summary.byCategory.PHYSICAL.findings,0);
});

test('§37 is universal for MS05 octaves, including a retained octave with interior melody',()=>{
  const falseChord={fingers:[1,2,4],rank:0,provenance:{rowId:'TEST_NON_BEGINNER_OCTAVE'}};
  const lib={...library,chords:{...library.chords,'R:9:0:3:12':[falseChord]}};
  const triple=setup([[57,60,69]],{lib});
  assert.deepEqual(fingers(triple),[1,2,5]);
  assert(triple.primary.decisions[0].attempts.some(t=>t.p.source==='CHORD_LIBRARY'&&
    t.check.reasons.some(r=>r.code==='BEGINNER_OCTAVE_REQUIRED'&&r.actual===4)));
  assert.deepEqual(fingers(setup([[57,60,64,69]])),[1,2,3,5]);
  const [low,inner,high]=fingers(setup([[57,60,69]],{hand:'L'}));
  assert.deepEqual([low,high],[5,1]);
  assert([2,3,4].includes(inner));
  const held=setup([
    [{key:57,duration:4},{key:69,duration:4}],
    {key:60,voice:'2'},{key:64,voice:'2'},{key:60,voice:'2'}
  ]);
  assert.deepEqual(fingers(held).slice(0,2),[1,5]);
  assert(fingers(held).slice(2).every(f=>[2,3,4].includes(f)));
  const ascending=setup([60,72]);
  assert(ascending.primary.attacks.every(n=>n.finger!=null));
  assert.notDeepEqual(fingers(ascending),[1,5],'sequential octave must not force 1–5');
  const corrupted=structuredClone(triple.primary);
  corrupted.attacks.at(-1).finger=4;
  const prior=JSON.stringify(corrupted);
  assert(auditPrimaryFingering({...triple.settings,primary:corrupted}).findings.some(f=>f.rule==='§37 F03'));
  assert.equal(JSON.stringify(corrupted),prior);
});

test('MS07 full library trajectory starts and ends inside bricks and leaves actual positions fixed',()=>{
  const pitches=[75,76,81,84,88,93,96,100,105,108,107];
  const physical=makePrimaryGeometry(controlRightSequentialAccess(measuredRightNeutralProfile),'R');
  const testCase=setup(pitches,{cuts:[4,7],centers:[81,93,104],physical,
    chosen:[['MS12',0,0],['MS07',1,9],['MS12',10,10]]});
  const {primary,audit,settings}=testCase;
  const arp=primary.decisions.find(d=>d.type==='MS07');
  assert.deepEqual(arp.attackIds,[2,3,4,5,6,7,8,9,10]);
  assert.deepEqual(fingers(testCase).slice(1,10),[3,1,2,3,1,2,3,1,2]);
  assert.equal(arp.chosen.source,'ARPEGGIO_LIBRARY');
  assert(arp.attempts[0].check.trajectory.some(p=>p.entry?.distance===5));
  assert(audit.boundaryChecks.some(b=>b.selected==='MS07_LIBRARY_TRANSITION'));
  assert(audit.arpInterfaces.length===2);
  assert(audit.arpInterfaces.every(b=>b.state==='APPLICABLE'));
  const staticOnly=assignPrimaryFingering({...settings,rules:{octave:true,dynamicMS07:false}});
  assert(staticOnly.attacks.slice(1,10).every(n=>n.finger==null));
  assert.deepEqual(primary.attacks.slice(1,10).map(n=>n.positionCenter),[81,81,81,93,93,93,104,104,104]);
  assert.equal(audit.summary.byCategory.PHYSICAL.findings,0);
});

test('MS07 cannot use dynamic frames to override an occupied higher-priority finger',()=>{
  const r=setup([[{key:46,duration:9,voice:'2'},{key:47,duration:9,voice:'2'}],
    60,64,67,72,76,79,84],{cuts:[4,6],centers:[64,76,82],
    chosen:[['MS10',0,0],['MS07',1,7]]});
  const first=r.primary.decisions[0],arp=r.primary.decisions[1];
  assert.equal(first.type,'MS10');
  assert.deepEqual(fingers(r).slice(0,2),[1,2]);
  assert.equal(arp.chosen,null);
  assert(arp.attempts.some(t=>t.check.filter==='F02'&&t.check.reasons.some(x=>x.code==='FINGER_BUSY')));
  assert.equal(r.audit.summary.byCategory.PHYSICAL.findings,0);
});

const heldSpecialProfile={
  hand:'right',green:[-5,4],yellow:[-7,5],
  pairs:{12:[2,2,9,11],13:[2,2,11,12],14:[2,2,14,14],15:[2,5,12,14],23:[2,2,4,5],
    24:[2,4,5,7],25:[4,5,9,9],34:[2,2,4,5],35:[2,4,7,7],45:[2,2,2,4]}
};
const heldRules={octave:true,dynamicMS07:true,dynamicHolds:true};

test('held octave admits a joint pose and exact release in both hands; baseline still rejects',()=>{
  for(const hand of ['R','L']){
    const mirror=n=>hand==='R'?n:132-n;
    const items=[[{key:mirror(59),duration:4},mirror(64),{key:mirror(71),duration:4}],
      mirror(62),mirror(64),mirror(62),mirror(64)];
    const physical=makePrimaryGeometry({...heldSpecialProfile,hand:hand==='R'?'right':'left'},hand);
    const chosen=[['MS05',0,0],['MS08',1,4]];
    const opts={centers:[66],hand,physical,chosen};
    const base=setup(items,{...opts,rules:{...heldRules,dynamicHolds:false}});
    assert.deepEqual(fingers(base).slice(3),[null,null,null,null]);
    const fixed=setup(items,{...opts,rules:heldRules});
    assert.deepEqual(fingers(fixed).slice(3),[2,3,2,3]);
    const accepted=fixed.primary.decisions.at(-1).attempts.find(a=>a.check.ok);
    assert(accepted.check.poses.some(p=>p.evidence==='HELD_CONTACT_JOINT_MODEL'));
    assert(accepted.check.poses.some(p=>p.evidence==='AT_SUPPORT_RELEASE'));
    assert.equal(fixed.audit.summary.byCategory.PHYSICAL.findings,0);
    assert.equal(fixed.primary.attacks[6].positionCenter,66);
  }
});

test('unsupported neutral reach stays rejected and real pair limits remain in force',()=>{
  const geometry=makePrimaryGeometry(heldSpecialProfile,'R');
  const pair=[{key:59,finger:1},{key:64,finger:3},{key:71,finger:5}];
  const support=pair.filter(n=>n.finger!==3);
  assert(!geometry.pose(66,pair).ok);
  assert.equal(geometry.pose(66,pair,{support}).zone,'YELLOW');
  const tooSmall=makePrimaryGeometry({...heldSpecialProfile,pairs:{...heldSpecialProfile.pairs,35:[2,4,6,6]}},'R');
  assert(!tooSmall.pose(66,pair,{support}).ok);
  assert(!geometry.pose(66,[{key:59,finger:1},{key:64,finger:5},{key:71,finger:3}],{support}).ok);
});

test('MS05 SE02 needs exact personal evidence and remains a separate selection',()=>{
  const items=[[62,64,74],69];
  const chosen=[['MS05',0,0],['MS12',1,1]];
  const profile=capability=>({...heldSpecialProfile,specialExecution:{SE02:capability}});
  const confirmed={confirmed:true,hand:'right',keys:[[62,64]]};
  const rules={...heldRules,specialExecution:true};
  const opts={chosen,rules,cuts:[1],centers:[69,70]};
  const unknown=setup(items,{...opts,physical:makePrimaryGeometry(profile(undefined),'R')});
  const required=unknown.primary.specialExecution[0];
  const candidate=required.options.find(o=>o.code==='SE02'&&o.state==='NEEDS_VERIFICATION');
  assert(candidate.reasons.some(r=>r.code==='INDIVIDUAL_DOUBLE_THUMB_UNCONFIRMED'));
  const denied=setup(items,{...opts,physical:makePrimaryGeometry(profile({...confirmed,confirmed:false}),'R')});
  assert(denied.primary.specialExecution[0].rejected.some(r=>r.reason==='INDIVIDUAL_DOUBLE_THUMB_DENIED'));
  const result=setup(items,{...opts,physical:makePrimaryGeometry(profile(confirmed),'R')});
  const group=result.primary.specialExecution[0];
  const option=group.options.find(o=>o.code==='SE02'&&o.state==='VERIFIED');
  assert.deepEqual(option.attacks.map(a=>[a.key,a.finger]),[[62,1],[64,1],[74,5]]);
  assert.deepEqual(fingers(result).slice(0,3),[null,null,null]);
  assert.equal(result.audit.boundaryCategories.AWAITING_ADAPTATION,1);
  const primaryBefore=JSON.stringify(result.primary);
  const selected=auditPrimaryFingering({...result.settings,primary:result.primary,selections:{[group.structureId]:option.id}});
  assert.equal(selected.boundaryCategories.CONFIRMED_SPECIAL,1);
  assert.equal(selected.summary.assigned,1);
  assert.equal(JSON.stringify(result.primary),primaryBefore);
  const unapproved=auditPrimaryFingering({...unknown.settings,primary:unknown.primary,selections:{[group.structureId]:candidate.id}});
  assert(unapproved.selectionResults[0].selectionRejected);
  assert.equal(unapproved.boundaryCategories.CONFIRMED_SPECIAL,0);
});

test('SE01 proposes separate provisional timings, never silently accepts unconfirmed timing or rewrites canonical ties',()=>{
  const result=setup([[62,64,74],69],{chosen:[['MS05',0,0],['MS12',1,1]],
    centers:[69],physical:makePrimaryGeometry(heldSpecialProfile,'R'),rules:{...heldRules,specialExecution:true}});
  const group=result.primary.specialExecution[0];
  const drafts=group.options.filter(o=>o.code==='SE01');
  assert(drafts.length);
  assert(drafts.every(o=>o.state==='NEEDS_VERIFICATION'&&o.validation.ok&&
    o.reasons.some(r=>r.code==='ARPEGGIATION_ORDER_AND_TIMING_UNCONFIRMED')));
  assert(drafts.every(o=>new Set(o.attacks.map(a=>a.onset)).size===3));
  assert(result.primary.attacks.slice(0,3).every(n=>n.onset===0&&n.end===1&&n.finger==null));
});

test('TR01 chooses a feasible yellow landing with better continuation before the static green tiebreak',()=>{
  const physical={
    reach:(_center,key,finger)=>key===60?(finger===2?'GREEN':null):key===68?(finger===3?'GREEN':null):
      finger===3?'GREEN':finger===4?'YELLOW':null,
    pose:(_center,contacts)=>({ok:true,zone:contacts.some(c=>c.key===69&&c.finger===4)?'YELLOW':'GREEN'}),
    transitionWitnesses:center=>[center]
  };
  const options={cuts:[1],centers:[60,68],physical,chosen:[['MS12',0,0],['MS01',1,2],['MS12',3,3]]};
  const fixed=setup([60,69,69,68],options);
  const old=setup([60,69,69,68],{...options,rules:{octave:true,dynamicMS07:true,dynamicHolds:true}});
  assert.deepEqual(fingers(old),[2,3,3,3]);
  assert.deepEqual(fingers(fixed),[2,4,4,3]);
  assert.equal(fixed.primary.attacks[1].zone,'YELLOW');
  const step=fixed.primary.decisions.find(d=>d.attackIds.includes(2)).preferences.find(x=>x.criterion==='TR01_DYNAMIC_COMFORT');
  assert.equal(step.status,'GEOMETRIC_PREFERENCE');
  assert.equal(fixed.audit.boundaryChecks[0].tr01.pairs[0].comfort,'UNVERIFIED');
});
