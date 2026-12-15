import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import editor from '../../editor/core.js';
import {calculateV21} from '../fingering-v21/engine.mjs';
import {calculateV3} from './engine.mjs';

const [out,...inputs]=process.argv.slice(2);
if(!out||!inputs.length)throw Error('Usage: node study.mjs output backup.json [backup.json ...] [Interstellar.xml]');
const hash=input=>createHash('sha256').update(input).digest('hex');
const sources=new Map();
for(const path of inputs) {
  const data=readFileSync(path);
  if(/\.xml$/i.test(path)) {
    globalThis.DOMParser=createRequire(import.meta.url)(process.env.PLAY12_XML_DOM??'linkedom').DOMParser;
    sources.set('interstellar',{title:'Interstellar Suite',sourceHash:hash(data),
      score:editor.importXML(data.toString(),{'P1:1':'R','P1:2':'L'}),manual:{}});
  } else for(const doc of JSON.parse(data).documents) {
    const key=doc.title.match(/happy birthday|clocks|creep|pirate/i)?.[0].toLowerCase();
    if(key&&!sources.has(key)) {
      if(hash(doc.source)!==doc.sourceHash)throw Error('Source hash mismatch '+doc.title);
      sources.set(key,doc);
    }
  }
}
const options={beamWidth:16,maxStates:250000,budgetPortions:[250000,250000,250000]};
const save=(name,data)=>writeFileSync(join(out,name+'.json'),JSON.stringify(data)+'\n');
const count=items=>items.reduce((tot,key)=>(tot[key]=(tot[key]??0)+1,tot),{});
const summary=run=>({ms:Math.round(run.elapsed_ms),...run.decisionTrace.summary,validation:run.validation.conflicts,
  search:Object.fromEntries(Object.entries(run.diagnostics).map(([hand,d])=>[hand,d.search])),
  omissions:count(run.contacts.filter(c=>run.contactAssignments[c.id]==null).map(c=>run.details[c.id].reasonCode))});
const deltas=(a,b)=>Object.fromEntries(Object.entries(b.contactAssignments).filter(([id,f])=>a.contactAssignments[id]!==f)
  .map(([id,f])=>[id,[a.contactAssignments[id]??null,f]]));

const test008=['P1.m14.e0','P1.m14.e1','P1.m14.e2','P1.m14.e3','P1.m15.e0','P1.m15.e1','P1.m15.e2',
  'P1.m16.e0','P1.m16.e1','P1.m16.e2','P1.m17.e0','P1.m17.e1','P1.m17.e2'];
mkdirSync(out,{recursive:true});
for(const [title,doc] of sources) {
  const opts={...options,sourceHash:doc.sourceHash};
  const run=calculateV3(editor,doc.score,doc.manual,opts);
  const base=calculateV21(editor,doc.score,doc.manual,opts);
  const stats={title:doc.title,sourceHash:doc.sourceHash,scoreHash:hash(JSON.stringify(doc.score)),options,
    base:summary(base),v3:summary(run),changes:deltas(base,run)};
  if(['clocks','happy birthday'].includes(title)) {
    save(title+'-trace',run.decisionTrace);
    save(title+'-automatic',{title:doc.title,sourceHash:doc.sourceHash,assignments:run.assignments,
      contactAssignments:run.contactAssignments});
  }
  if(title==='happy birthday') {
    const route=(r)=>test008.map(id=>r.contactAssignments[id]??0).join('');
    stats.test008={legacy:route(base),automatic:route(run),controlled:{}};
    for(const [name,expected] of Object.entries({entry:'4155',A:'4155423211542',B:'4155423211531',C:'4155312311531'})) {
      const fixed=new Map(test008.slice(0,expected.length).map((id,i)=>[id,Number(expected[i])]));
      const checked=calculateV3(editor,doc.score,doc.manual,{...opts,diagnosticRequired:fixed});
      stats.test008.controlled[name]={requested:expected,actual:route(checked),...summary(checked),
        firstDifference:[...fixed].find(([id,f])=>checked.contactAssignments[id]!==f)?.[0]??null,
        outcomes:Object.fromEntries(test008.map(id=>{
          const v=checked.decisionTrace.decisions[id];
          return [id,{...v,attempts:checked.diagnostics.R.candidateLayers[v.layer].attempts}];
        }))};
    }
    stats.ablations={};
    for(const mechanism of ['joint','centralization','generators','dfr','connections','global']) {
      const off=calculateV3(editor,doc.score,doc.manual,mechanism==='centralization'?{...opts,comparison:{centralization:false}}:
        {...opts,ablations:{[mechanism]:false}});
      stats.ablations[mechanism]={...summary(off),changes:deltas(run,off)};
    }
  }
  save(title+'-verification',stats);
  console.log(title,stats.base.assignedAttacks,stats.v3.assignedAttacks,stats.v3.attacks,
    Object.keys(stats.changes).length,stats.base.ms,stats.v3.ms,stats.v3.omissions);
}
