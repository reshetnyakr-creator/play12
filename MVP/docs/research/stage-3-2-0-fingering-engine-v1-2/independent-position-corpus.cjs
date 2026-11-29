'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {Q}=require('../../../editor/core');
const {inspectLayers}=require('./independent-position.cjs');
const {snapshot,run}=require('./engine.cjs');
const [base,folder]=process.argv.slice(2);
const before=require(path.resolve(base));
const cmp=(a,b)=>new Q(a).cmp(b);
const historical=require('./quality-summary.json');
const out={};
for(const name of Object.keys(historical)){
  const score=JSON.parse(fs.readFileSync(path.join(folder,name+'.json'),'utf8')).score;
  const input=snapshot(score);
  const older=before.run(before.snapshot(score)), newer=run(input);
  assert.deepEqual(older.events,newer.events);
  assert.deepEqual(older.manual,newer.manual);
  assert.deepEqual(older.contacts,newer.contacts);
  assert.deepEqual(older.releases,newer.releases);
  assert.deepEqual(older.special,newer.special);
  assert.ok(older.validation.ok&&newer.validation.ok);
  out[name]={assigned:Object.values(newer.assignments).filter(x=>x.finger!=null).length,
    E03:newer.releases.length,E07:newer.exceptions.length,hands:{}};
  for(const hand of ['L','R']){
    const layers=[];
    const contacts=newer.contacts.filter(c=>c.hand===hand&&newer.map[c.id]!=null)
      .sort((a,b)=>cmp(a.start,b.start));
    for(const c of contacts){
      if(!layers.length||cmp(c.start,layers.at(-1)[0].start)!==0)layers.push([]);
      layers.at(-1).push(c);
    }
    const replay=result=>{
      let active=[];
      const inputs=layers.map(layer=>{
        const time=layer[0].start;
        const breakBefore=active.every(c=>cmp(c.end,time)<0);
        active=[...active.filter(c=>cmp(c.end,time)>0),...layer];
        return {breakBefore,active:active.map(c=>({key:c.key,finger:result.map[c.id]}))};
      });
      return inspectLayers(inputs,hand,input.profile.comfortSpan);
    };
    const old=replay(older), current=replay(newer);
    const count=xs=>xs.filter(x=>x.transfer).length;
    const expected=historical[name].hands[hand];
    assert.equal(count(old),expected.beforeTransfers);
    assert.equal(count(current),expected.afterTransfers);
    const at=layers.findIndex(l=>l[0].start==='574/1');
    const sample=name==='interstellar'&&hand==='R'&&at>=0?{old:old[at],new:current[at]}:undefined;
    out[name].hands[hand]={layers:layers.length,beforeTransfers:count(old),afterTransfers:count(current),
      withoutPreviousWitness:current.filter(x=>!x.previousPositionWitness).length,sample};
  }
}
console.log(JSON.stringify(out,null,2));
