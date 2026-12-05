'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const E=require('../editor/core');
const profile=require('../editor/beginner.json');
const {calculateV12}=require('../editor/v12-worker-entry.cjs');
const path='../docs/research/stage-3-2-0-fingering-engine-v1-2/';
const {snapshot,run}=require(path+'engine.cjs');
const {solveHand}=require(path+'search.cjs');
const {certify}=require(path+'feasibility.cjs');
const {verify}=require(path+'verify.cjs');

function note(id,key,start=0,end=1,hand='R',extra={}){
  return {id,ids:[id],key,start:String(start),end:String(end),hand,...extra};
}
function input(contacts, manual={}){
  const events=Object.fromEntries(contacts.flatMap((c,i)=>c.ids.map(id=>[id,{id,voice:String(i+1)}])));
  const score={source:{title:'Synthetic'},score:{parts:[{measures:[{number:17,events:Object.values(events)}]}]}};
  return {contacts,events,score,profile,manual,chords:[]};
}
function search(contacts,force={}, flags={}){
  return solveHand(contacts,{},profile,{constraints:{domains:new Map(),chords:new Map()},
    force,...flags});
}

test('C01–C11 and exhaustive R13: all ordered finger tuples for 2–5 keys, both hands',()=>{
  let checked=0;
  for(const hand of ['R','L'])for(let size=2;size<=5;size++){
    const contacts=Array.from({length:size},(_,i)=>note('c'+i,60+i,0,1,hand));
    for(let n=0;n<5**size;n++){
      const values=contacts.map((_,i)=>Math.floor(n/5**i)%5+1);
      const expected=values.every((f,i)=>i===0||(hand==='R'?values[i-1]<f:values[i-1]>f));
      const force=Object.fromEntries(contacts.map((c,i)=>[c.id,values[i]]));
      assert.equal(search(contacts,force).status,expected?'exact':'infeasible',hand+':'+values);
      assert.equal(certify(input(contacts,force),contacts).status,expected?'feasible':'infeasible',hand+':'+values);
      checked++;
    }
  }
  assert.equal(checked,7800);
});
test('C12–C15: repeated chords, different chords and a retained contact in another voice',()=>{
  const low=note('low',60,0,2);
  const a=note('a',62,1,2), b=note('b',64,1,2);
  const repeat=[note('r1',60,2,3),note('r2',62,2,3),note('r3',64,2,3)];
  const changed=[note('x1',61,3,4),note('x2',65,3,4)];
  const contacts=[low,a,b,...repeat,...changed];
  const result=run(input(contacts));
  assert.equal(Object.keys(result.map).length,contacts.length);
  assert.deepEqual(result.validation.chordOrder,[]);
  assert.equal(search([low,a],{low:4,a:2}).status,'infeasible');
  assert.equal(certify(input([low,a],{low:4,a:2}),[low,a]).status,'infeasible');
});
test('C16–C17: tie continuation is checked as one physical contact',()=>{
  const evt=(id,midi,start,duration,extra={})=>({id,kind:'note',hand:'R',staff:1,voice:'1',
    pitch:{midi},editor_supported:true,editor_onset_q:String(start),start_quarters:String(start),
    duration_quarters:String(duration),...extra});
  const score={score:{parts:[{id:'P1',measures:[{events:[
    evt('head',60,0,1,{ties:['start']}),evt('tail',60,1,1,{ties:['stop']}),
    evt('other',62,1,1,{voice:'2'})
  ]}]}]}};
  const source=snapshot(score);
  const tied=source.contacts.find(c=>c.ids.includes('head'));
  const other=source.contacts.find(c=>c.ids.includes('other'));
  assert.deepEqual(tied.ids,['head','tail']);
  assert.equal(search([tied,other],{[tied.id]:4,[other.id]:2}).status,'infeasible');
  const result=run(source);
  assert.equal(result.assignments.head.finger,result.assignments.tail.finger);
  assert.equal(Object.values(result.assignments).filter(a=>a.finger!=null).length,3);
  assert.deepEqual(result.validation.chordOrder,[]);
});
test('C18–C20: independent hands, input permutation and absolute transposition',()=>{
  const l=note('left',55,0,1,'L'), a=note('a',60), b=note('b',64);
  const original=run(input([l,a,b]));
  const reversed=run(input([b,a,l]));
  assert.deepEqual(original.map,reversed.map);
  assert.equal(Object.keys(original.map).length,3);
  for(const shift of [-12,1,12]){
    const contacts=[a,b].map(c=>({...c,key:c.key+shift}));
    assert.equal(search(contacts,{a:1,b:3}).status,'exact');
    assert.equal(search(contacts,{a:3,b:1}).status,'infeasible');
  }
});
test('C21–C24: thumb-under, crossing and arpeggios only constrain held keys',()=>{
  const a=note('a',60,0,1,'R',{arpeggio:{group:'test'},soundEnd:'4'});
  const b=note('b',62,1,2,'R',{arpeggio:{group:'test'}});
  for(const force of [{a:3,b:1},{a:4,b:2},{a:2,b:2}]){
    assert.equal(search([a,b],force).status,'exact');
    assert.equal(search([{...a,end:'3/2'},b],force).status,'infeasible');
  }
});
test('C25–C26: locks are preserved and speculative or fallback paths cannot cross held fingers',()=>{
  const contacts=[note('a',60),note('b',62)];
  const source=input(contacts,{a:3,b:1});
  const result=run(source);
  assert.deepEqual(result.map,{});
  assert.equal(result.attempts.R.status,'infeasible');
  assert.equal(result.assignments.a.status,'manual');
  assert.deepEqual(result.validation.chordOrder[0].source,['manual','manual']);
  for(const flags of [{hardPosition:true,hardDifferent:true},{hardRetention:true},{budget:1},{}]){
    assert.notEqual(search(contacts,source.manual,flags).status,'exact');
  }
});
test('C27 and C30: independent event audit catches fabricated output and source/manual data are preserved',()=>{
  const contacts=[note('a',60),note('b',62)];
  const source=input(contacts);
  const saved=structuredClone(source);
  const result=run(source);
  result.assignments.a.finger=4;
  result.assignments.b.finger=1;
  const report=verify(source,result);
  assert.equal(report.ok,false);
  assert.equal(report.failures.includes('CHORD_FINGER_ORDER_VIOLATION'),true);
  assert.deepEqual(report.chordOrder[0],{code:'CHORD_FINGER_ORDER_VIOLATION',rule:'R13',severity:'error',
    composition:'Synthetic',measures:[[17],[17]],position:'0/1',hand:'R',ids:['a','b'],
    eventIds:[['a'],['b']],midi:[60,62],fingers:[4,1],holds:[['0','1'],['0','1']],source:['engine','engine']});
  assert.deepEqual(source,saved);

  const score=structuredClone(source.score);
  score.score.parts[0].measures[0].events.forEach((e,i)=>Object.assign(e,{
    kind:'note',editor_supported:true,editor_onset_q:'0',start_quarters:'0',duration_quarters:'1',
    hand:'R',staff:1,pitch:{midi:60+i*2},source_fingering:i===0?4:1
  }));
  const doc={title:'Synthetic',mode:'source',score,run:{profile,contacts},manual:{}};
  const before=structuredClone(doc);
  assert.deepEqual(E.validateDocument(doc).warnings.find(x=>x.rule==='R13').source,['source','source']);
  assert.deepEqual(E.validateDocument(doc,{a:5}).warnings.find(x=>x.rule==='R13').source,['manual','source']);
  assert.deepEqual(doc,before);
  const worker=calculateV12(score,profile,{a:4,b:1});
  assert.equal(worker.search_status,'partial');
  assert.equal(worker.validation.warnings[0].rule,'R13');
});
