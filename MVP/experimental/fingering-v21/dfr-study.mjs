import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import editor from '../../editor/core.js';
import {layersFor,patternsFor} from '../fingering-v2/structures.mjs';
import {makeHandState,reachabilityMap} from '../fingering-v2/dfr.mjs';
import {positionAndTransition} from '../fingering-v2/search.mjs';
import {calculateV21,contextualBeginnerTransitions} from './engine.mjs';
import {exactReferenceSearch} from './exact-reference.mjs';
import {experimentalProfile} from './profile.mjs';

const [input,out,commit]=process.argv.slice(2);
if (!input||!out) throw Error('Usage: node dfr-study.mjs BACKUP.json OUTPUT_DIR [COMMIT]');
const wanted={hb:/happy birthday/i,cl:/clocks/i};
const sources=JSON.parse(readFileSync(input)).documents;
const windows=[
  ['TEST-002-1','P1.m6.e0','P1.m8.e0'],
  ['TEST-002-2','P1.m14.e0','P1.m16.e0'],
  ['TEST-002-3','P1.m18.e0','P1.m20.e0'],
  ['opening','P1.m0.e2','P1.m2.e2'],
  ['octave-and-arpeggio','P1.m4.e1','P1.m6.e3'],
  ['late-position-1','P1.m14.e0','P1.m16.e0'],
  ['late-position-2','P1.m18.e0','P1.m20.e0']
];
const clocks=[
  ['central-and-little-finger','P1.m5.e0','P1.m6.e4'],
  ['round-16','P1.m15.e0','P1.m15.e7']
];
const options={beamWidth:16,maxStates:250000,budgetPortions:[250000,250000,250000],commit};
mkdirSync(out,{recursive:true});
const save=(name,data)=>writeFileSync(join(out,name),JSON.stringify(data,null,2)+'\n');
const result={options,works:{}};
for(const [key,pattern] of Object.entries(wanted)){
  const doc=sources.find(d=>pattern.test(d.title));
  if(!doc) throw Error('Missing score '+key);
  const probes=key==='hb'?windows:clocks;
  const run=calculateV21(editor,doc.score,doc.manual??{},
    {...options,sourceHash:doc.sourceHash,dfrDiagnostics:{fullMapAttacks:probes.map(p=>p[1])}});
  const trace=run.decisionTrace;
  save(key+'-decision-trace.json',trace);
  save(key+'-automatic.json',{schema:'play12-fingering-trial/1',version:run.version,commit,kind:'automatic',
    sourceHash:doc.sourceHash,title:doc.title,notes:editor.events(doc.score).map(n=>({
      id:n.id,midi:n.pitch.midi,hand:n.hand,onsetQ:n.editor_onset_q,durationQ:n.duration_quarters,
      sourceFinger:n.source_fingering??null,finger:run.assignments[n.id]??null
    }))});
  const contacts=run.contacts.filter(n=>n.hand==='R').map(n=>({...n,start:new editor.Q(n.start),end:new editor.Q(n.end)}));
  const layers=layersFor(contacts);
  const patterns=patternsFor(layers);
  const byId=new Map(contacts.map(n=>[n.id,n]));
  function stateFor(first) {
    const f=trace.dfr.frames[trace.decisions[first].stateRef];
    const hydrate=c=>({...byId.get(c.id),...c});
    const constraints=new Map();
    for(const o of trace.hands.R.patternOccurrences){
      if(byId.get(o.at).start.cmp(byId.get(first).start)<0)
        constraints.set(o.key+'#'+o.phase,o.signature);
    }
    return {shape:f.anchors.map(hydrate),active:f.contacts.map(hydrate),
      last:f.last?hydrate(f.last):null,patterns:constraints};
  }
  function window([name,first,last]){
    const lo=layers.findIndex(layer=>layer.some(n=>n.id===first)), hi=layers.findIndex(layer=>layer.some(n=>n.id===last));
    if(lo<0||hi<lo) throw Error('Missing canonical boundary: '+first+' – '+last);
    const selected=layers.slice(lo,hi+1);
    const initial=stateFor(first);
    const entry=selected[0][0];
    const targets=selected.slice(1).flat();
    const counts={}, samples={};
    const settings={initial,dfr:true,maxChecks:40000,patternsForWindow:()=>new Map([...patterns]
      .filter(([i])=>i>=lo&&i<=hi).map(([i,p])=>[i-lo,p]))};
    const paths=exactReferenceSearch(selected.flat(),{...settings,onRoute:route=>{
      const first=route.path[0], fingerprint=(first.transition?.variant??first.transition?.TR??'DIRECT')+
        '/'+first.assignments.map(n=>n.finger).join('');
      counts[fingerprint]=(counts[fingerprint]??0)+1;
      samples[fingerprint]??={status:route.status,path:route.path.map(({at,assignments,transition,status})=>({
        at,assignments,transition:transition?.variant??transition?.TR??null,status
      }))};
    }});
    const comparisons=[];
    if(name.startsWith('TEST-002')){
      for(const finger of [2,3]){
        const proposed={...entry,finger};
        const motion=positionAndTransition(initial,[proposed],initial.active,[entry],'R',{
          evaluateTransition:contextualBeginnerTransitions,handProfile:experimentalProfile,dfr:true,dfrReference:true,positionContinuity:true});
        const target=makeHandState({at:entry.start,hand:'R',shape:motion.shape,active:[...initial.active,proposed],
          profile:experimentalProfile});
        for(const move of motion.transitions.filter(t=>['TR01','TR02','TR03'].includes(t.TR))){
          const label=move.variant??move.TR;
          let sample=null;
          const independent=move.applicability==='FAIL'?null:exactReferenceSearch(selected.flat(),{
            ...settings,maxChecks:12000,required:new Map([[entry.id,finger]]),
            transitionFilter:(candidate,index)=>index!==0||(candidate?.variant??candidate?.TR)===label,
            onRoute:route=>{sample??=route.path.map(({at,assignments,transition,status})=>({
              at,assignments,transition:transition?.variant??transition?.TR??null,status
            }));}
          });
          comparisons.push({finger,transition:label,applicability:move.applicability,reasons:move.reasons,
            trajectory:move.dfr??null,thumbMovement:move.TR==='TR03'?'THUMB_INVOLVED_TRAJECTORY_UNMEASURED':null,
            durationQ:String(entry.start.sub(initial.last.end)),
            targetConfigurationId:target.configurationId,targetMap:reachabilityMap(target,targets),
            matchingCompleteRoutes:independent?independent.routes.PASS+independent.routes.UNKNOWN:0,
            status:independent?.status??'NOT_APPLICABLE',independent,example:sample});
        }
      }
    }
    const fixedSequences=name==='opening'?[[1,1,2,1,4,3,1,1],[1,1,2,1,3,2,1,1],[2,2,3,2,5,4,2,2]]:
      name==='round-16'?[[5,4,3],[4,3,2],[5,4,2]]:[];
    const checks=fixedSequences.map(sequence=>({sequence,result:exactReferenceSearch(selected.flat(),{
      ...settings,required:new Map(selected.flat().slice(0,sequence.length).map((n,i)=>[n.id,sequence[i]]))
    })}));
    return {name,first,last,startQ:String(entry.start),
      notes:selected.flat().map(n=>({id:n.id,midi:n.key,atQ:String(n.start),releaseQ:String(n.end),automatic:run.assignments[n.id]})),
      before:trace.dfr.frames[trace.decisions[first].stateRef],paths,counts,samples,comparisons,checks};
  }
  result.works[key]={title:doc.title,sourceHash:doc.sourceHash,summary:trace.summary,
    metrics:trace.dfr.metrics,windows:probes.map(window)};
}
save('dfr-study.json',result);
