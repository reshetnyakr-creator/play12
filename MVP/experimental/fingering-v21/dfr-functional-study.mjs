import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import editor from '../../editor/core.js';
import {makeHandState,reachabilityMap} from '../fingering-v2/dfr.mjs';
import {compareDfrRoutes} from '../fingering-v2/dfr-decision.mjs';
import {layersFor,patternsFor} from '../fingering-v2/structures.mjs';
import {positionAndTransition} from '../fingering-v2/search.mjs';
import {calculateV21,contextualBeginnerTransitions} from './engine.mjs';
import {exactReferenceSearch} from './exact-reference.mjs';
import {experimentalProfile} from './profile.mjs';

const [backup,out,baseEngine,commit]=process.argv.slice(2);
if(!backup||!out||!baseEngine) throw Error('Usage: node dfr-functional-study.mjs BACKUP OUTPUT BASE_ENGINE [COMMIT]');
const baseline=(await import(pathToFileURL(baseEngine))).calculateV21;
const documents=JSON.parse(readFileSync(backup)).documents;
const attacks=['P1.m6.e0','P1.m14.e0','P1.m18.e0'];
const options={beamWidth:16,maxStates:250000,budgetPortions:[250000,250000,250000],commit};
const testIds={
  '001':[['P1.m4.e0'],['P1.m12.e0']],
  '002':[['P1.m5.e0','P1.m5.e1','P1.m5.e2',...Array.from({length:4},(_,i)=>'P1.m6.e'+i)]],
  '003':[['P1.m14.e0','P1.m14.e1','P1.m14.e2','P1.m14.e3','P1.m15.e0','P1.m15.e1','P1.m15.e2']],
  '004':[['P1.m0.e2','P1.m0.e3','P1.m1.e0','P1.m1.e1','P1.m1.e2','P1.m2.e0','P1.m2.e1','P1.m2.e2']],
  '005':[4,12].map(m=>['P1.m'+m+'.e0','P1.m'+m+'.e1','P1.m'+m+'.e2','P1.m'+(m+1)+'.e0']),
  '006':[[0,1,2].map(i=>'P1.m5.e'+i),[0,1,2].map(i=>'P1.m13.e'+i)],
  '007':[[0,1,2,3].map(i=>'P1.m6.e'+i)],
  '008':[['P1.m15.e0','P1.m15.e1','P1.m15.e2','P1.m16.e0']],
  '009':[[0,1,2,3].map(i=>'P1.m14.e'+i),[0,1,2,3].map(i=>'P1.m18.e'+i)]
};
const save=(name,data)=>writeFileSync(join(out,name),JSON.stringify(data,null,2)+'\n');
mkdirSync(out,{recursive:true});

function exportFingering(doc,run) {
  return {schema:'play12-fingering-trial/1',version:run.version,commit,kind:'automatic',
    sourceHash:doc.sourceHash,title:doc.title,notes:editor.events(doc.score).map(n=>({
      id:n.id,midi:n.pitch.midi,hand:n.hand,onsetQ:n.editor_onset_q,durationQ:n.duration_quarters,
      sourceFinger:n.source_fingering??null,finger:run.assignments[n.id]??null
    }))};
}

function summarize(run,control) {
  const trace=run.decisionTrace;
  const hands=Object.fromEntries(Object.entries(trace.hands).map(([hand,data])=>{
    const byRepeat=new Map();
    for(const p of data.patternOccurrences){
      if(!byRepeat.has(p.key+'#'+p.phase)) byRepeat.set(p.key+'#'+p.phase,new Set());
      byRepeat.get(p.key+'#'+p.phase).add(p.signature);
    }
    return [hand,{pg:data.groups.length,visited:data.search.visited,usage:data.dfrUsage??null,
      repeatViolations:[...byRepeat.values()].filter(values=>values.size>1).length,
      transitions:data.transitions.map(row=>({to:row.to,selected:row.selected.TR,variant:row.selected.variant,
        applicability:row.selected.applicability,preference:row.selected.dfr?.comparison,
        diagnostic:row.selected.diagnosticConstraint??false})).filter(row=>control.has(row.to))}];
  }));
  return {summary:trace.summary,ms:run.elapsed_ms,hands,conflicts:run.validation.conflicts,
    selected:Object.fromEntries([...control].map(id=>[id,trace.decisions[id]]))};
}

function studyWindow(run,first,count,finger,family,resetBinding) {
  const trace=run.decisionTrace;
  const contacts=run.contacts.filter(n=>n.hand==='R').map(n=>({...n,start:new editor.Q(n.start),end:new editor.Q(n.end)}));
  const byId=new Map(contacts.map(n=>[n.id,n]));
  const layers=layersFor(contacts);
  const patterns=patternsFor(layers);
  const i=layers.findIndex(row=>row.some(n=>n.id===first));
  const key=patterns.get(i);
  const frame=trace.dfr.frames[trace.decisions[first].stateRef];
  const hydrate=n=>({...byId.get(n.id),...n});
  const prior=trace.hands.R.patternOccurrences.filter(p=>i>layers.findIndex(row=>row.some(n=>n.id===p.at)));
  const patternState=prior.filter(p=>!resetBinding||p.key!==key?.key||p.phase!==key.phase);
  const bindings=new Map(patternState.map(p=>[p.key+'#'+p.phase,p.signature]));
  const initial={shape:frame.anchors.map(hydrate),active:frame.contacts.map(hydrate),
    last:frame.last?hydrate(frame.last):null,patterns:bindings};
  const rows=layers.slice(i,i+count);
  const goals=rows.slice(1).map((row,j)=>{
    const pattern=patterns.get(i+j+1);
    return row.map(n=>({...n,repeatPhase:pattern?pattern.key+'#'+pattern.phase:null}));
  });
  const entry={...byId.get(first),finger};
  const motion=positionAndTransition(initial,[entry],initial.active,rows[0],'R',{
    dfr:true,functionalDfr:true,dfrReference:true,dfrGoals:goals.slice(0,2),
    handProfile:experimentalProfile,evaluateTransition:contextualBeginnerTransitions,positionContinuity:true
  });
  const transition=motion.transitions.find(t=>(t.variant??t.TR)===family);
  const state=makeHandState({hand:'R',at:entry.start,shape:[...initial.active,entry],
    active:[...initial.active,entry],profile:experimentalProfile});
  const current=reachabilityMap(state,goals.flat());
  let sample;
  const exact=exactReferenceSearch(rows.flat(),{
    dfr:true,functionalDfr:false,maxChecks:4000,initial,required:new Map([[first,finger]]),
    patternsForWindow:()=>new Map([...patterns].filter(([at])=>at>=i&&at<i+count).map(([at,p])=>[at-i,p])),
    transitionFilter:(tr,offset)=>offset!==0||(tr?.variant??tr?.TR)===family,
    onRoute:route=>{sample??=route.path.map(({at,assignments,transition,status})=>
      ({at,assignments,transition:transition?.variant??transition?.TR??null,status}));}
  });
  return {first,last:frame.last,anchors:frame.anchors,held:frame.contacts,finger,family,
    inheritedBinding:key?bindings.get(key.key+'#'+key.phase)??null:null,
    comparisonCondition:resetBinding?'SHARED_SIGNATURE_DIAGNOSTIC_NEW_BINDING':'PRESERVE_EXISTING_FE10_BINDING',
    targets:goals.map(row=>row.map(n=>({id:n.id,midi:n.key,time:String(n.start)}))),
    L1andL2:current.map(row=>({finger:row.finger,targets:row.entries.map(({key,L1,L2,action})=>({key,L1,L2,action}))})),
    L3:transition?.dfr?.L3??{status:transition?.applicability,reasons:transition?.reasons},
    L4:transition?.dfr?.targets?.map(t=>({id:t.id,kind:t.kind,shape:t.shape.map(n=>({key:n.key,finger:n.finger})),forecast:t.L4})),
    exact,sample};
}

function checkPrefixes(run,first,window,sequences) {
  const trace=run.decisionTrace;
  const contacts=run.contacts.filter(n=>n.hand==='R').map(n=>({...n,start:new editor.Q(n.start),end:new editor.Q(n.end)}));
  const byId=new Map(contacts.map(n=>[n.id,n]));
  const layers=layersFor(contacts);
  const i=layers.findIndex(row=>row.some(n=>n.id===first));
  const rows=layers.slice(i,i+window);
  const patterns=patternsFor(layers);
  const frame=trace.dfr.frames[trace.decisions[first].stateRef];
  const hydrate=n=>({...byId.get(n.id),...n});
  const initial={shape:frame.anchors.map(hydrate),active:frame.contacts.map(hydrate),last:frame.last?hydrate(frame.last):null,
    patterns:new Map(trace.hands.R.patternOccurrences.filter(p=>byId.get(p.at).start.cmp(rows[0][0].start)<0)
      .map(p=>[p.key+'#'+p.phase,p.signature]))};
  return sequences.map(sequence=>{
    let sample;
    const result=exactReferenceSearch(rows.flat(),{initial,dfr:true,functionalDfr:true,maxChecks:4000,
      required:new Map(rows.flat().slice(0,sequence.length).map((note,j)=>[note.id,sequence[j]])),
      patternsForWindow:()=>new Map([...patterns].filter(([at])=>at>=i&&at<i+window).map(([at,p])=>[at-i,p])),
      onRoute:route=>{sample??=route.path.map(({at,assignments,dfr})=>({at,assignments,L1andL2:dfr?.entries}));}
    });
    return {sequence,result,sample};
  });
}

const results={options,works:{}};
for(const [name,pattern] of Object.entries({hb:/happy birthday/i,cl:/clocks/i})) {
  const doc=documents.find(d=>pattern.test(d.title));
  const opts={...options,sourceHash:doc.sourceHash};
  const control=name==='hb'?new Set(Object.values(testIds).flat(2)):
    new Set([...Array.from({length:8},(_,i)=>'P1.m15.e'+i),...Array.from({length:5},(_,i)=>'P1.m6.e'+i),'P1.m5.e0']);
  const run=(extra={})=>calculateV21(editor,doc.score,doc.manual??{},{...opts,...extra});
  const A=baseline(editor,doc.score,doc.manual??{},{...opts,commit:'a7848c2995245e80c9e626d88197b78b6fee6711'});
  const OFF=run({dfrMode:'off'});
  const B=run({dfrDiagnostics:{fullMapAttacks:name==='hb'?attacks:['P1.m5.e0','P1.m15.e0']}});
  const fixed=run({budgetPortions:[]});
  const changed=editor.events(doc.score).flatMap(n=>
    A.assignments[n.id]===B.assignments[n.id]?[]:[{id:n.id,key:n.pitch.midi,from:A.assignments[n.id]??null,
      to:B.assignments[n.id]??null,dfr:B.decisionTrace.decisions[n.id]?.dfrPreference??null}]);
  const between=[OFF,A,B].map(r=>summarize(r,control));
  const automatic=exportFingering(doc,B);
  save(name+'-automatic.json',automatic);
  save(name+'-decision-trace.json',B.decisionTrace);
  const work=results.works[name]={sourceHash:doc.sourceHash,comparison:{OFF:between[0],A:between[1],B:between[2]},
    fixed:fixed.decisionTrace.summary,changed,
    controls:Object.fromEntries(Object.entries(name==='hb'?testIds:{central:[['P1.m5.e0',...Array.from({length:5},(_,i)=>'P1.m6.e'+i)]],
      round16:[[0,1,2,3,4,5,6,7].map(i=>'P1.m15.e'+i)]}).map(([key,groups])=>[key,groups.map(ids=>
      ids.map(id=>({id,note:automatic.notes.find(note=>note.id===id)?.midi,
        OFF:OFF.assignments[id]??null,A:A.assignments[id]??null,B:B.assignments[id]??null}))) ]))};
  if(name==='cl'){
    work.prefixes={round16:checkPrefixes(B,'P1.m15.e0',6,[[5,4,3],[4,3,2],[5,4,2]]),
      central:checkPrefixes(B,'P1.m5.e0',4,[[2,1,3,5],[2,1,3,4],[3,2,1,5]])};
  }
  if(name==='hb'){
    work.prefixes={opening:checkPrefixes(B,'P1.m0.e2',8,[[1,1,2,1,3,2,1,1],[2,2,3,2,5,4,2,2]])};
    const required=new Map(attacks.map(id=>[id,2]));
    const C=run({diagnosticRequired:required});
    const D=run({diagnosticRequired:required,diagnosticTransitions:new Map(attacks.map(id=>[id,'TR03-B']))});
    work.comparison.C=summarize(C,control);
    work.comparison.D=summarize(D,control);
    work.windows=attacks.map(first=>{
      const variants=[2,3].flatMap(finger=>['TR01','TR03-B'].map(family=>studyWindow(B,first,5,finger,family,true)));
      const retained=studyWindow(B,first,5,2,'TR01',false);
      const pairs=[];
      for(let i=0;i<variants.length;i++)for(let j=i+1;j<variants.length;j++){
        const a=variants[i].L4?.[0]?.forecast,b=variants[j].L4?.[0]?.forecast;
        pairs.push({a:i,b:j,outcome:a&&b?compareDfrRoutes(a,b):'INCOMPARABLE',
          reverse:a&&b?compareDfrRoutes(b,a):'INCOMPARABLE'});
      }
      return {first,variants,retained,pairs};
    });
  }
}
save('dfr-functional-study.json',results);
