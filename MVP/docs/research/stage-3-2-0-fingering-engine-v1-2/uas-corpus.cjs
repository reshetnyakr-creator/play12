'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {Q}=require('../../../editor/core');
const {run,snapshot}=require('./engine.cjs');
const {inspectLayers}=require('./independent-position.cjs');
const wide=require('../stage-3-1-0-fingering-architecture-audit/wide-evidence.json');
const historical=require('../stage-3-0-10-fingering-priority/results.json');
const [folder,baselinePath]=process.argv.slice(2);
const baseline=require(path.resolve(baselinePath));
const cmp=(a,b)=>new Q(a).cmp(b);
const amounts={time:541,'no-surprises':1101,clocks:195,interstellar:5249,saints:60};
const controls={'P1.m37.e7':5,'P1.m37.e8':2,'P1.m37.e3':1,'P1.m37.e4':2,'P1.m37.e5':3,
  'P1.m37.e6':4,'P1.m45.e10':5,'P1.m45.e2':2,'P1.m45.e3':1};
function countTransfers(result,profile,hand){
  const layers=new Map();
  for(const c of result.contacts){
    if(c.hand!==hand||result.map[c.id]==null)continue;
    const at=new Q(c.start).toString();
    if(!layers.has(at))layers.set(at,[]);
    layers.get(at).push(c);
  }
  let active=[];
  const trace=[...layers].sort(([a],[b])=>cmp(a,b)).map(([at,newContacts])=>{
    const breakBefore=active.every(c=>cmp(c.end,at)<0);
    active=[...active.filter(c=>cmp(c.end,at)>0),...newContacts];
    return {breakBefore,active:active.map(c=>({key:c.key,finger:result.map[c.id]}))};
  });
  return inspectLayers(trace,hand,profile.comfortSpan).filter(r=>r.transfer).length;
}

const report={};
for(const [name,expected] of Object.entries(amounts)){
  try{
    const {score}=JSON.parse(fs.readFileSync(path.join(folder,name+'.json'),'utf8'));
    const start=performance.now();
    const input=snapshot(score);
    const contactMs=performance.now()-start;
    const searchStart=performance.now();
    const actual=run(input);
    const searchMs=performance.now()-searchStart-actual.verificationMs;
    const previous=baseline.run(baseline.snapshot(score));
    const repeat=run(input);
    assert.deepEqual(actual.assignments,repeat.assignments);
    assert.deepEqual(actual.contacts,repeat.contacts);
    assert.deepEqual(actual.exceptions,repeat.exceptions);
    assert.ok(actual.validation.ok,JSON.stringify(actual.validation.failures));
    assert.deepEqual(actual.events,previous.events);
    assert.deepEqual(actual.manual,previous.manual);
    assert.equal(Object.values(actual.assignments).filter(a=>a.finger!=null).length,expected);
    assert.deepEqual(actual.releases,previous.releases);
    assert.deepEqual(actual.special,previous.special);
    const edge=e=>JSON.stringify([e.from,e.to]);
    assert.deepEqual(actual.exceptions.map(edge).sort(),previous.exceptions.map(edge).sort());
    if(historical[name])assert.deepEqual(actual.exceptions.map(edge).sort(),historical[name].proof.map(edge).sort());
    if(name==='time'){
      assert.equal(actual.releases.length,9);
      assert.equal(actual.special.length,1);
      assert.equal(actual.special[0].diagnostic.positions.length,2);
      for(const [id,finger] of Object.entries(controls)){
        assert.equal(actual.assignments[id].finger,finger,id);
        assert.equal(input.manual[id],undefined);
      }
    }
    const hands=Object.fromEntries(['L','R'].map(hand=>[hand,{
      before:countTransfers(previous,input.profile,hand),after:countTransfers(actual,input.profile,hand)
    }]));
    const contacts=new Map(actual.contacts.flatMap(c=>c.ids.map(id=>[id,c])));
    const pairs=(wide[name]?.exceptions??[]).map(e=>{
      const fingers=e.ids.map(id=>actual.assignments[id].finger);
      const [first,second]=e.ids.map(id=>contacts.get(id));
      const simultaneous=cmp(first.end,second.start)>0&&cmp(second.end,first.start)>0;
      if(simultaneous)assert.deepEqual(fingers,e.fingers);
      return {ids:e.ids,fingers,simultaneous};
    });
    const triads=(wide[name]?.audits??[]).map(e=>{
      const fingers=e.ids.map(id=>actual.assignments[id].finger);
      assert.deepEqual(fingers,[5,2,1]);
      return {ids:e.ids,fingers};
    });
    report[name]={assigned:expected,reproducible:true,ms:{contacts:contactMs,search:searchMs,verify:actual.verificationMs},E03:actual.releases.length,E07:actual.exceptions.length,hands,
      pairs,triads,fingerChanges:Object.entries(actual.assignments).flatMap(([id,a])=>{
        const before=previous.assignments[id]?.finger;
        return before===a.finger?[]:[[id,before,a.finger]];
      })};
  }catch(error){
    report[name]={status:'FAIL',rootCause:'MUSICAL_REGRESSION',message:error.message};
    process.exitCode=1;
  }
}
console.log(JSON.stringify(report,null,2));
