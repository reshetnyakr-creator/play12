'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {Q}=require('../../../editor/core');
const {run,snapshot}=require('./engine.cjs');
const {solveHand,groupLayers,position,compareCost}=require('./search.cjs');
const {continuePosition}=require('./position-model.cjs');
const {policy,middleFingers}=require('../stage-3-0-7-wide-chord-fingering/chord-experiment.cjs');
const [baselineFile,scoreDirectory]=process.argv.slice(2);
const baseline=require(path.resolve(baselineFile));
const names=['time','no-surprises','clocks','interstellar','saints'];
const dimension=['R22 repeat','directed order','adjacent fingers','black-key preference','comfort and transfers','excess span','center displacement','L4'];
const scorePart=(a,b)=>a.findIndex((x,i)=>x!==b[i]);
const cmp=(a,b)=>new Q(a).cmp(b);

function trace(contacts,map,profile){
  let prior=[],held=[],bindings=[],group=0,pose=0;
  const layers=groupLayers(contacts);
  return layers.map(layer=>{
    const at=layer[0].start;
    const retained=held.filter(c=>cmp(c.end,at)>0);
    if(!held.length||held.every(c=>cmp(c.end,at)<0)){group++;pose=0;bindings=[];}
    const active=[...retained,...layer];
    const next=continuePosition(bindings,active.map(c=>({...c,finger:map[c.id]})),profile);
    bindings=next.bindings;
    if(next.transfer)pose++;
    const center=position(layer,map,profile);
    const shift=prior.length?Math.round(Math.abs(center-position(prior,map,profile))):0;
    const value={at,group,pose,center,shift,transfer:next.transfer,active:active.map(c=>c.id),
      binding:bindings.map(c=>[c.finger,c.key]),previous:prior.map(c=>c.id),current:layer.map(c=>c.id)};
    prior=layer;held=active;
    return value;
  });
}

const report={};
for(const name of names){
  const score=JSON.parse(fs.readFileSync(path.join(scoreDirectory,name+'.json'),'utf8')).score;
  const a=baseline.run(baseline.snapshot(score)),input=snapshot(score),b=run(input);
  assert.ok(a.validation.ok&&b.validation.ok);
  assert.deepEqual(a.score,b.score);
  assert.deepEqual(a.events,b.events);
  assert.deepEqual(a.manual,b.manual);
  assert.deepEqual(a.contacts,b.contacts);
  assert.deepEqual(a.releases,b.releases);
  assert.deepEqual(a.exceptions,b.exceptions);
  assert.deepEqual(a.special,b.special);
  assert.ok(Object.values(b.assignments).every(x=>x.finger!=null));
  const active=b.contacts.filter(c=>b.map[c.id]!=null);
  const byId=new Map(active.map(c=>[c.id,c]));
  const chords=(input.chords??[]).filter(ids=>ids.every(id=>byId.has(id))).map(ids=>ids.map(id=>byId.get(id)));
  const constraints=policy(chords,active,input.profile);
  for(const group of chords)if(group.length===3&&middleFingers(group,input.profile).includes(2)&&
    !group[1].ids.some(id=>input.manual?.[id]!=null))constraints.domains.set(group[1].id,[2]);
  const out={hands:{},notes:[],movement:[],alternatives:[]};
  const eventMeta=new Map();
  for(const part of score.score.parts)for(const m of part.measures)
    for(const e of m.events)eventMeta.set(e.id,{measure:m.number,pitch:e.pitch});
  for(const hand of ['L','R']){
    const contacts=active.filter(c=>c.hand===hand);
    const cfg={constraints,events:input.events,locks:input.manual,budget:3_000_000};
    const solve=(force,profile=input.profile)=>solveHand(contacts,input.map??{},profile,{...cfg,force});
    const old=solve(a.map),selected=solve(b.map);
    assert.equal(old.status,'exact');
    assert.equal(selected.status,'exact');
    assert.deepEqual(selected.cost,b.attempts[hand].cost);
    const first=scorePart(old.cost,selected.cost);
    const left=trace(contacts,a.map,input.profile),right=trace(contacts,b.map,input.profile);
    const zeros={...input.profile,weights:Object.fromEntries(Object.keys(input.profile.weights).map(k=>[k,0]))};
    const unweighted=solve({},zeros);
    const negative=solve({}, {...input.profile,weights:Object.fromEntries(Object.keys(input.profile.weights).map(k=>[k,-1e6]))});
    out.hands[hand]={old:old.cost,selected:selected.cost,firstDifference:dimension[first]??'equal',
      zeroL4:unweighted.cost,negativeL4:negative.cost,
      mandatoryStable:[unweighted,negative].every(x=>x.status==='exact'&&compareCost(x.cost.slice(0,7),selected.cost.slice(0,7))===0),
      beforeTransfers:left.filter(x=>x.transfer).length,afterTransfers:right.filter(x=>x.transfer).length};
    for(const [i,now] of right.entries()){
      const before=left[i];
      if(now.shift!==before.shift)out.movement.push({hand,at:now.at,delta:now.shift-before.shift,
        before:before.shift,after:now.shift,previous:now.previous,current:now.current,
        beforeTransfer:before.transfer,afterTransfer:now.transfer});
      for(const id of now.current)for(const event of byId.get(id).ids){
        if(a.assignments[event].finger===b.assignments[event].finger)continue;
        out.notes.push({event,hand,key:byId.get(id).key,...eventMeta.get(event),
          before:a.assignments[event].finger,after:b.assignments[event].finger,
          group:now.group,beforePose:before.pose,afterPose:now.pose,at:now.at,
          beforeBinding:before.binding,afterBinding:now.binding,
          next:right[i+1]?.current??[],firstHandPathDifference:dimension[first]??'equal',
          classification:'undetermined_individually'});
      }
    }
    const top=out.movement.filter(x=>x.hand===hand&&x.delta>0).sort((a,b)=>b.delta-a.delta).slice(0,3);
    for(const m of top){
      const i=right.findIndex(x=>x.at===m.at);
      const ids=[...new Set([...m.previous,...m.current,...left[Math.max(0,i-1)].active,...left[i].active])];
      const forced=solve(Object.fromEntries(ids.map(id=>[id,a.map[id]])));
      const decisive=forced.cost?scorePart(forced.cost,selected.cost):-1;
      out.alternatives.push({...m,forcedContacts:ids.map(id=>[id,byId.get(id).key,a.map[id],b.map[id]]),
        status:forced.status,rank:forced.cost,selectedRank:selected.cost,
        firstDifference:dimension[decisive]??'equal_or_unknown',
        classification:forced.status!=='exact'?'undetermined':compareCost(forced.cost,selected.cost)<0?'suspicious':
          decisive<0?'equal':decisive===7?'L4':decisive<=5?'pedagogical':'center_metric',
        downstreamChanges:forced.map?contacts.filter(c=>forced.map[c.id]!==b.map[c.id]).length:null});
    }
  }
  report[name]=out;
}
console.log(JSON.stringify(report,null,2));
