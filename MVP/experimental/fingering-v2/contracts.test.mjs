import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import editor from '../../editor/core.js';
import {calculateExperimental,normalize,validateResults} from './adapter.mjs';
import {lookupChord,lookupInterval,arpeggios} from './libraries.mjs';
import {classifyPosition,evaluateTransition,assessPose,authorHand} from './model.mjs';
import {recognizeArpeggio,structuresFor,layersFor} from './structures.mjs';
import chords from './data/chord.json' with {type:'json'};

const note = (id,midi,at,span=1,extra={})=>({kind:'note',id,hand:'R',voice:'1',pitch:{midi},
  editor_onset_q:String(at),duration_quarters:String(span),editor_supported:true,method:{finger:null},...extra});
const score = notes=>({editor:{schema:'play12-editor/1',sharedUnison:true},
  score:{parts:[{id:'P1',measures:[{events:notes}]}]}});
const run = (notes,locks,options)=>calculateExperimental(editor,score(notes),locks,options);
const normalized = notes=>normalize(editor,score(notes)).normalized;
const seq = (keys,at=0,hand='R')=>keys.map((key,i)=>note('n'+(at+i),key,at+i,1,{hand}));
const byId = (id,hand)=>chords.sheets.filter(s=>s.hand===hand).flatMap(s=>s.rows).find(r=>r[0]===id);
const midi = row=>row[4].split(' – ').map(n=>{
  const [,s,acc,o]=n.match(/([A-G])([♯♭]?)(\d+)/);
  return 12*(+o+1)+{C:0,D:2,E:4,F:5,G:7,A:9,B:11}[s]+(acc==='♯'?1:acc==='♭'?-1:0);
});
const variants = (id,hand)=>lookupChord(hand,midi(byId(id,hand))).filter(c=>c.provenance.rowId===id)
  .map(c=>c.fingers.join(''));
const ranks = rank=>rank.map(c=>c.pair.join(''));

test('T01 immutable input and manual finger mapped by source ID',()=>{
  const input=score([note('a',64,'1/3','2/3'),note('b',60,0,1,{hand:'L'})]);
  const before=structuredClone(input);
  const output=calculateExperimental(editor,input,{a:3});
  assert.deepEqual(input,before);
  assert.deepEqual(Object.keys(output.assignments),['a','b']);
  assert.equal(output.assignments.a,3);
  assert.equal(output.contacts.find(c=>c.id==='a').start,'1/3');
});
test('T02 tie and subsequent repeat have separate physical attacks',()=>{
  const r=run([note('a',60,0,1,{ties:['start']}),note('b',60,1,1,{ties:['stop']}),note('c',60,2)]);
  assert.equal(r.contacts.length,2);
  assert.deepEqual(r.contacts[0].ids,['a','b']);
  assert.equal(r.assignments.a,r.assignments.b);
});
test('T03 simultaneous chord remains one layer',()=>{
  const r=run([note('g',67,0),note('c',60,0),note('e',64,0)]);
  assert.equal(new Set(r.contacts.map(c=>c.start)).size,1);
  assert.equal(new Set(Object.values(r.assignments)).size,3);
  assert.equal(r.diagnostics.R.structures.arpeggios.length,0);
});
test('T04 held contact remains reserved after a change of position',()=>{
  const r=run([note('a',64,0,3),note('b',60,0),note('c',62,1)],{a:3,b:1,c:1});
  assert.equal(r.assigned,3);
  assert.notEqual(r.details.b.groupId,r.details.c.groupId);
  assert.equal(r.assignments.a,3);
  assert.equal(r.contacts.find(c=>c.id==='a').end,'3/1');
});
test('T05 all library counts, row validations and byte digests',()=>{
  const actual=spawnSync(process.execPath,[new URL('./export.mjs',import.meta.url).pathname],{encoding:'utf8'});
  assert.equal(actual.status,0,actual.stderr);
  for (const n of [480,144,288]) assert.match(actual.stdout,new RegExp('count: '+n));
});
test('T06 approved chord comment exceptions',()=>{
  assert.deepEqual(variants('47-08-2','L'),['531']);
  for (const id of ['47-03-2','47-06-2','47-11-2']) assert.deepEqual(variants(id,'L').sort(),['521','531']);
  for (const sheet of chords.sheets.filter(s=>s.gid===102)) for (const row of sheet.rows.filter(r=>r[3]==='1'))
    assert.deepEqual(variants(row[0],'R'),['125','135']);
});
test('T07 duplicate physical lookup keys preserve both source IDs',()=>{
  const entries = chords.sheets.flatMap(s=>s.rows.map(r=>lookupChord(s.hand,midi(r))));
  assert(entries.some(rows=>new Set(rows.map(r=>r.provenance.rowId)).size>1));
  assert(lookupChord('R',[60,64,79]).length===0);
});
test('T08 immutable source snapshots while resolving variants',()=>{
  const snapshot=JSON.stringify(chords);
  lookupChord('L',[48,52,55]);
  assert.equal(JSON.stringify(chords),snapshot);
  assert.equal(arpeggios.filter(a=>a.alternatives.some(x=>x.partial)).length>0,true);
});
test('T09 all chord cycle classes and phases in both directions',()=>{
  for (const row of arpeggios) for (let phase=0;phase<3;phase++) for (const dir of [-1,1]) {
    const keys=[60+row.classes[phase]], wrap=x=>(x+9)%3;
    for (let i=0;i<6;i++) keys.push(keys.at(-1)+dir*row.steps[wrap(phase+dir*i-(dir<0?1:0))]);
    assert(recognizeArpeggio(normalized(seq(keys,0,row.hand))).some(m=>m.row.id===row.id && m.phase===phase && m.direction===dir));
  }
});
test('T10 candidates and full cycles distinguished for lengths 3, 4 and 7',()=>{
  for (const n of [3,4,7]) {
    const r=structuresFor(layersFor(normalized(seq([60,64,67,72,76,79,84].slice(0,n)))));
    assert(r.arps.some(a=>a.length===n && a.confidence===(n===3?'CANDIDATE':'CYCLE_MATCH')));
  }
});
test('T11 turn has one apex and a rest interrupts a run',()=>{
  const r=run(seq([60,64,67,72,67,64,60]));
  const up=r.diagnostics.R.structures.arpeggios.find(a=>a.direction===1);
  const down=r.diagnostics.R.structures.arpeggios.find(a=>a.direction===-1);
  assert.equal(up.ids.at(-1),down.ids[0]);
  assert.equal(r.contacts.length,7);
  const broken=seq([60,64,67,72]);
  broken[2].editor_onset_q='3'; broken[3].editor_onset_q='4';
  assert.equal(run(broken).diagnostics.R.structures.arpeggios.length,0);
});
test('T12 marked synthetic false-positive controls',()=>{
  const mixed=seq([60,64,67]); mixed[1].voice='2';
  for (const notes of [mixed,seq([60,63,69]),[note('a',60,0),note('b',64,0),note('c',67,1)]])
    assert.equal(run(notes).diagnostics.R.structures.arpeggios.length,0);
});
test('T13 interval lookup supports all four fixed-finger combinations and availability',()=>{
  const [a,b]=lookupInterval('R',60,64)[0].pair;
  assert(lookupInterval('R',60,64,'static',a).every(c=>c.pair[0]===a));
  assert(lookupInterval('R',60,64,'static',undefined,b).every(c=>c.pair[1]===b));
  assert.equal(lookupInterval('R',60,64,'static',a,b,[a],[b]).length,1);
  assert.equal(lookupInterval('R',60,64,'static',a,b,[],[b]).length,0);
});
test('T14 directions, C/A-sharp/B and all key geometries',()=>{
  const geometries = new Set();
  for (let n=60;n<72;n++) for (let d=1;d<=4;d++) {
    for (const mode of ['up','down']) for (const c of lookupInterval('L',n,n+d,mode)) {
      geometries.add(c.geometry); assert(c.pair[0]>c.pair[1]);
    }
  }
  assert.deepEqual([...geometries].sort(),['BB','BW','WB','WW']);
  assert.equal(lookupInterval('R',70,74)[0].provenance.rowId,'IL-04-X');
  assert.equal(lookupInterval('R',71,75)[0].provenance.rowId,'IL-04-Y');
});
test('T15 static octave defaults and interval lookup domain',()=>{
  assert.equal(ranks(lookupInterval('R',60,72))[0],'15');
  assert.equal(ranks(lookupInterval('L',60,72))[0],'51');
  assert.deepEqual(lookupInterval('R',60,73),[]);
  assert.deepEqual(lookupInterval('R',60,60),[]);
});
test('T16 preserves P97 ties and uncertainty of out-of-sample hand geometry',()=>{
  const top=lookupInterval('L',60,61).filter(c=>c.rank==='P1');
  assert.deepEqual(ranks(top),['21','32','43','54']);
  assert(top.every(c=>c.P97cost===0 && c.confidence==='UNKNOWN'));
  assert.equal(assessPose('R',[{key:61,finger:1},{key:67,finger:5}],authorHand).unknown,1);
  assert.equal(assessPose('R',[{key:60,finger:1},{key:67,finger:5}],{assessPair:()=> 'FORBIDDEN'}).reason,'HAND_LIMIT');
});
test('T17 overlapping fingers, more than five keys and cross-hand ownership',()=>{
  const r=run(Array.from({length:6},(_,i)=>note('n'+i,60+i,0)));
  assert.equal(r.assigned,5);
  assert(Object.values(r.unassignedReasons).includes('ACTIVE_CONTACT_CONFLICT'));
  const cross=run([note('r',60,0,2),note('l',60,1,1,{hand:'L'})]);
  assert.equal(cross.assigned,1);
  assert.equal(cross.unassignedReasons.l,'ACTIVE_CONTACT_CONFLICT');
  assert.equal(r.validation.conflicts.length,0);
});
test('T18 incompatible manual locks and unsupported substitution are diagnosed',()=>{
  const r=run([note('a',60,0,2),note('b',64,1),note('s',60,3,1,{substitution:true})],{a:2,b:2});
  assert.equal(r.unassignedReasons.a,'LOCK_CONFLICT');
  assert.equal(r.unassignedReasons.b,'LOCK_CONFLICT');
  assert.equal(r.unassignedReasons.s,'UNSUPPORTED_TR');
});
test('T19 small change in played notes can retain the position',()=>{
  const r=run(seq([60,62,64]),{n0:1,n1:2,n2:3});
  assert.equal(r.diagnostics.R.groups.length,1);
});
test('T20 group can span more than five successive attacks',()=>{
  const r=run(seq([60,60,60,60,60,60,60]));
  assert.equal(r.diagnostics.R.groups.length,1);
  assert.equal(r.assigned,7);
  assert.deepEqual(validateResults([],authorHand),[]);
});
const calibrated={assessTransition:()=>({timing:true,geometry:true})};
const from={contact:{id:'a',hand:'R',finger:3,key:64},reach:[60,64,67]};
const to=(finger,key,extra={})=>({contact:{id:'b',hand:'R',finger,key},change:true,reach:[64,67,72],...extra});
const tr=(id,target,held=[],time={seconds:.2},profile=calibrated)=>
  evaluateTransition(from,target,held,time,profile).find(t=>t.TR===id);

test('T21 TR01 requires a released hand and calibrated available time',()=>{
  assert.equal(tr('TR01',to(2,67)).applicability,'PASS');
  assert.equal(tr('TR01',to(2,67),[from.contact]).applicability,'FAIL');
  assert.equal(tr('TR01',to(2,67),[],{}).applicability,'UNKNOWN');
  assert.equal(tr('TR01',to(2,67),[],{seconds:0},{assessTransition:()=>({timing:false})}).applicability,'FAIL');
});
test('T22 TR02 reconfiguration preserves contacts and PC is independent',()=>{
  assert.equal(tr('TR02',to(4,67),[from.contact]).applicability,'PASS');
  assert.equal(tr('TR02',to(4,67,{change:false})).applicability,'FAIL');
  assert.equal(tr('TR02',to(4,67)).PC,'PC01');
  assert.equal(classifyPosition(from,to(4,70,{reach:[70]})),'PC02');
  assert.equal(classifyPosition(from,from),'PC00');
  assert.equal(classifyPosition(from,{}),'UNKNOWN');
});
test('T23 TR03 uses crossing direction and skill eligibility',()=>{
  assert.equal(tr('TR03',to(1,65)).applicability,'PASS');
  assert.equal(tr('TR03',to(4,65)).applicability,'FAIL');
  assert.equal(tr('TR03',to(1,65),[],{seconds:.2},{...calibrated,skills:{TR03:false}}).applicability,'FAIL');
});
test('T24 TR04 adjacent keys only and source contact must release',()=>{
  assert.equal(tr('TR04',to(3,65)).applicability,'PASS');
  assert.equal(tr('TR04',to(3,66)).applicability,'FAIL');
  assert.equal(tr('TR04',to(3,65),[from.contact]).applicability,'FAIL');
});
test('T25 TR05 repeated attack and a different finger',()=>{
  assert.equal(tr('TR05',to(2,64)).applicability,'PASS');
  assert.equal(tr('TR05',to(3,64)).applicability,'FAIL');
  assert.equal(tr('TR05',to(2,64),[from.contact]).applicability,'FAIL');
});
test('T26 TR06 needs true same-contact substitution and is unsupported by the adapter',()=>{
  const target=to(4,64,{contact:{...from.contact,finger:4}});
  assert.equal(tr('TR06',target,[from.contact]).applicability,'UNSUPPORTED');
  assert.equal(tr('TR06',target,[from.contact],{seconds:.2},{...calibrated,supportsSubstitution:true}).applicability,'PASS');
  assert.equal(tr('TR06',to(4,64),[from.contact]).applicability,'FAIL');
  const alternatives=evaluateTransition(from,to(1,65),[],{seconds:.2},calibrated);
  assert.equal(alternatives.filter(t=>t.applicability==='PASS').length,2);
});
test('T27 matching motor pattern and impossible identity with manual locks',()=>{
  const notes=[...seq([60,62,64]),...seq([60,62,64],6)];
  const same=run(notes,{n0:1,n6:1});
  assert.deepEqual([0,1,2].map(n=>same.assignments['n'+n]),[6,7,8].map(n=>same.assignments['n'+n]));
  const conflict=run(notes,{n0:1,n6:5});
  assert.equal(conflict.assignments.n0,1);
  assert.equal(conflict.assignments.n6,5);
  assert(conflict.diagnostics.R.patternExceptions.length>0);
});
test('T28 backtracks to preserve a future fixed contact',()=>{
  const r=run([note('a',60,0,2),note('b',64,1)],{b:1});
  assert.equal(r.assigned,2);
  assert.notEqual(r.assignments.a,1);
});
test('T29 deterministic results across repeated runs and strict uncertainty reporting',()=>{
  const notes=seq([60,64,67,72,67,64,60]);
  assert.deepEqual(run(notes).details,run(notes).details);
  const strict=run([note('a',60,0),note('b',63,0)],{},{mode:'strict'});
  assert.equal(strict.assigned,1);
  assert(Object.values(strict.unassignedReasons).includes('UNKNOWN_GEOMETRY'));
});
test('T30 exhaustive oracle, bounded beam and explicit budget',()=>{
  const notes=seq([60,64,67]);
  assert.deepEqual(run(notes,{}, {exhaustive:true}).assignments,run(notes,{}, {beamWidth:128}).assignments);
  const limited=run(notes,{}, {maxStates:1});
  assert.equal(limited.search_status,'budget_exhausted');
  assert(Object.values(limited.unassignedReasons).includes('SEARCH_BUDGET'));
});

const triad = () => [note('low',60,0),note('mid',64,0),note('high',67,0)];
const decisions = (r,kind)=>r.diagnostics.R.libraryDecisions.filter(d=>d.structureId.startsWith(kind+':'));
const vector = (r,notes)=>notes.map(n=>r.assignments[n.id]);

test('the chord primary wins over calculated comfortable placements and unknown is accepted',()=>{
  const notes=triad();
  const handProfile={assessPair:({low,high})=>low.finger===1&&high.finger===5?'UNKNOWN':'PRACTICAL'};
  const r=run(notes,{}, {handProfile});
  assert.deepEqual(vector(r,notes),[1,3,5]);
  assert.equal(decisions(r,'chord')[0].status,'APPLIED');
  assert.equal(r.details.low.confidence,'UNKNOWN');
  assert.equal(r.details.low.evidence.kind,'chord');
});
test('a lock disqualifies the chord primary and the approved alternative is used',()=>{
  const notes=[note('low',64,0),note('mid',67,0),note('high',72,0)];
  const r=run(notes,{mid:3});
  assert.deepEqual(vector(r,notes),[1,3,5]);
  const chord=decisions(r,'chord');
  assert.deepEqual(chord.map(d=>d.status),['REJECTED','APPLIED']);
  assert.deepEqual(chord[0].fingers,[1,2,5]);
  assert.equal(chord[0].reasons[0].code,'LOCK_CONFLICT');
  assert.equal(chord.at(-1).rank,1);
});
test('hard rejection allows a chord fallback and includes its cause',()=>{
  const notes=triad();
  const r=run(notes,{}, {handProfile:{assessPair:({low,high})=>low.finger===1&&high.finger===5?'FORBIDDEN':'PASS'}});
  assert.equal(r.assigned,3);
  assert(r.details.low.evidence.kind!=='chord');
  const chord=decisions(r,'chord');
  assert(chord.length>0 && chord.every(d=>d.status==='REJECTED'));
  assert.equal(chord[0].reasons[0].code,'HAND_LIMIT');
});
test('held contacts reject a library fingering with the occupying ID and finger',()=>{
  const notes=triad().map(n=>({...n,editor_onset_q:'1'}));
  const r=run([note('hold',55,0,2),...notes],{hold:1});
  const rejected=decisions(r,'chord')[0];
  assert.equal(rejected.status,'REJECTED');
  assert.equal(rejected.reasons[0].code,'ACTIVE_CONTACT_CONFLICT');
  assert.deepEqual(rejected.reasons[0].held,[{id:'hold',finger:1,key:55}]);
  assert.equal(r.assignments.hold,1);
});
test('strict uncertainty withholds a chord and cannot select a fallback',()=>{
  const r=run(triad(),{}, {mode:'strict',handProfile:{}});
  assert.equal(r.assigned,0);
  assert.equal(r.unassignedReasons.low,'UNKNOWN_GEOMETRY');
  assert.deepEqual(decisions(r,'chord').map(d=>d.status),['UNRESOLVED']);
});
test('a complete arpeggio preserves the primary across its entire segment at beam 1',()=>{
  const notes=seq([60,64,67,72]);
  const r=run(notes,{}, {beamWidth:1});
  assert.deepEqual(vector(r,notes),[1,2,3,1]);
  assert(notes.every(n=>r.details[n.id].evidence.kind==='arpeggio'));
  assert.equal(new Set(notes.map(n=>r.details[n.id].candidateId)).size,1);
  assert.deepEqual(decisions(r,'arp').map(d=>d.status),['APPLIED']);
});
test('a future manual finger rules out the arpeggio primary before its first note',()=>{
  const notes=seq([60,64,67,72]);
  const r=run(notes,{n3:4});
  assert.deepEqual(vector(r,notes),[4,1,2,4]);
  const arp=decisions(r,'arp');
  assert.equal(arp[0].status,'REJECTED');
  assert(arp[0].reasons.some(reason=>reason.code==='LOCK_CONFLICT' && reason.id==='n3'));
  assert.equal(arp.at(-1).status,'APPLIED');
});
test('arpeggio fallback requires rejection of every available candidate',()=>{
  const r=run(seq([60,64,67,72]),{n0:5});
  assert.equal(r.assigned,4);
  assert.equal(r.assignments.n0,5);
  assert(decisions(r,'arp').length>1);
  assert(decisions(r,'arp').every(d=>d.status==='REJECTED'));
});
test('budget expiration within an arpeggio is inconclusive and assigns no prefix',()=>{
  const r=run(seq([60,64,67,72]),{}, {maxStates:2});
  assert.equal(r.assigned,0);
  assert.equal(r.search_status,'budget_exhausted');
  assert.deepEqual(decisions(r,'arp').map(d=>d.status),['BUDGET']);
  assert(Object.values(r.unassignedReasons).every(r=>r==='SEARCH_BUDGET'));
});

test('a rejected incoming transition can disqualify only the chord primary',()=>{
  const notes=[note('previous',65,0),note('low',64,1),note('mid',67,1),note('high',72,1)];
  const r=run(notes,{previous:2},{handProfile:{assessTransition:()=>({geometry:false})}});
  assert.deepEqual(vector(r,notes),[2,1,3,5]);
  const chord=decisions(r,'chord');
  assert.deepEqual(chord.map(d=>d.status),['REJECTED','APPLIED']);
  assert(chord[0].reasons[0].transitions.some(t=>t.reasons.includes('GEOMETRY_REJECTED')));
});

test('lack of a modelled transition does not reject a complete library candidate',()=>{
  const chord=[note('low',60,1),note('mid',64,1),note('high',67,1)];
  const r=run([note('hold',55,0,2),note('previous',57,0),...chord],{hold:4,previous:1});
  assert.deepEqual(vector(r,chord),[1,3,5]);
  assert.equal(decisions(r,'chord')[0].status,'APPLIED');
  assert(decisions(r,'chord')[0].reasons.some(reason=>reason.code==='TRANSITION_UNMODELLED'));
});

test('a single compact triad and its repeated incomplete tail share the approved key mapping',()=>{
  const keys=[67,64,60,67,64,60,67,64];
  const notes=seq(keys);
  assert.equal(run(notes.slice(0,3)).details.n0.evidence.kind,'broken-chord');
  const result=run(notes);
  assert.deepEqual(vector(result,notes),[5,3,1,5,3,1,5,3]);
  assert.equal(result.diagnostics.R.structures.brokenChords[0].length,8);
  assert(result.diagnostics.R.libraryDecisions.some(d=>d.kind==='broken-chord'&&d.provenance.rowId==='47-00-0'));
});
test('successive reversed-order broken shapes use their actual inversions across a measure boundary',()=>{
  const notes=seq([67,60,64,67,60,64,72,64,67,72,64]);
  const input=score(notes);
  input.score.parts[0].measures=[{events:notes.slice(0,4)},{events:notes.slice(4)}];
  const result=calculateExperimental(editor,input);
  const structures=result.diagnostics.R.structures.brokenChords;
  assert.deepEqual(structures.slice(0,2).map(s=>s.keys),[[60,64,67],[64,67,72]]);
  assert.equal(result.details.n0.evidence.provenance.rowId,'47-00-0');
  assert.equal(result.details.n6.evidence.provenance.rowId,'47-00-1');
  assert.equal(result.assignments.n0,result.assignments.n3);
});
test('cross-register arpeggios retain the arpeggio library in both directions and on reversal',()=>{
  for (const keys of [[60,64,67,72],[72,67,64,60],[60,64,67,72,67,64,60]]) {
    const result=run(seq(keys));
    assert.equal(result.diagnostics.R.structures.brokenChords.length,0);
    assert(result.diagnostics.R.libraryDecisions.some(d=>d.kind==='arpeggio'&&d.status==='APPLIED'));
    assert(result.diagnostics.R.structures.arpeggios.some(a=>a.continuous));
  }
});
test('confirmed shape incompatibility closes the old group after release without rejecting the note',()=>{
  const notes=seq([60,64]);
  const r=run(notes,{n0:1,n1:2},{handProfile:{assessPair:()=> 'FORBIDDEN'},
    diagnosticNoteIds:['n1']});
  assert.equal(r.assigned,2);
  assert.notEqual(r.details.n0.groupId,r.details.n1.groupId);
  const trace=r.diagnostics.R.addressed.n1;
  assert.equal(trace.candidates.length,5);
  assert.equal(trace.candidates[1].position.reason,'HAND_LIMIT');
  assert.equal(trace.candidates[1].active.reason,undefined);
  assert.equal(trace.candidates[1].outcome,'SELECTED');
});
test('addressed diagnostics preserve standard assignments and distinguish beam limits',()=>{
  const notes=seq([60,64,67,72]);
  const normal=run(notes,{}, {beamWidth:1});
  const traced=run(notes,{}, {beamWidth:1,diagnosticNoteIds:['n0']});
  assert.deepEqual(normal.assignments,traced.assignments);
  assert.equal(normal.diagnostics.R.addressed,undefined);
  assert.equal(traced.diagnostics.R.addressed.n0.candidates.length,5);
  const budget=run(notes,{}, {maxStates:2,diagnosticNoteIds:['n0']});
  assert.equal(budget.diagnostics.R.addressed.n0.status,'SEARCH_BUDGET');
});

test('a fermata extension occupies its finger past the notated end',()=>{
  const extended=note('a',60,0,1,{fermataPerformance:{attack:'0/1',end:'2/1',trail:true}});
  const result=run([extended,note('b',64,1)],{a:1});
  assert.equal(result.contacts.find(c=>c.id==='a').end,'2/1');
  assert.equal(result.assignments.a,1);
  assert.notEqual(result.assignments.b,1);
});
