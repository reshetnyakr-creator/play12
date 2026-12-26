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
function setup(items,{hand='R',cuts=[],centers,physical=model,chosen,lib=library}={}){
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
  const settings={ms,transitions,physical,library:lib};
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
