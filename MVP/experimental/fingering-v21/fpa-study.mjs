import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import editor from '../../editor/core.js';
import {calculateV21} from './engine.mjs';

export const sourceHash='760b8ac9b8a9fc5d13da240c59ec991167c477f6ec68488f5a34cd7f3c2ee72f';
const prefix='1121321121431153141343324112132112143115314155';
export const segments={A:'423211542',B:'423211531',C:'312311531'};
export const settings={beamWidth:16,maxStates:250000,budgetPortions:[250000,250000,250000]};
export function loadHappyBirthday(path) {
  const fixture=JSON.parse(readFileSync(path));
  const doc=fixture.documents?.find(row=>row.sourceHash===sourceHash)??fixture;
  if(doc.sourceHash!==sourceHash||doc.source&&createHash('sha256').update(doc.source).digest('hex')!==sourceHash)
    throw Error('Unexpected TEST–008.2 source');
  return doc;
}
export function diagnosticConstraint(doc,label,joint=true) {
  const right=editor.events(doc.score).filter(n=>n.hand==='R');
  const map=new Map([...prefix+segments[label]].map((finger,i)=>[right[i].id,Number(finger)]));
  if(label==='A'&&joint) {
    for(const i of [15,40,53]) map.set(right[i].id,4);
    for(const i of [16,41,54]) map.set(right[i].id,2);
  }
  return map;
}
export function diagnostics(doc,run) {
  const right=editor.events(doc.score).filter(n=>n.hand==='R');
  const trace=run.decisionTrace;
  const focus=right.slice(42,55).map(note=>({
    id:note.id,key:note.pitch.midi,finger:run.assignments[note.id]??null,
    decision:trace.decisions[note.id],relatedRepeats:trace.hands.R.patternOccurrences.filter(r=>r.at===note.id)
      .flatMap(r=>trace.hands.R.patternOccurrences.filter(other=>other.key===r.key&&other.phase===r.phase))
  }));
  return {summary:trace.summary,focus,path:focus.map(row=>row.finger??'-').join(''),
    conflicts:run.validation.conflicts,search:trace.hands.R.search,
    fpa:trace.fpa?.hands.R??null};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [input,out,base,commit]=process.argv.slice(2);
  const doc=loadHappyBirthday(input);
  const baseline=(await import(pathToFileURL(resolve(base)))).calculateV21;
  mkdirSync(out,{recursive:true});
  const save=(name,payload)=>writeFileSync(join(out,name),JSON.stringify(payload,null,2)+'\n');
  const run=(calculate,options)=>calculate(editor,doc.score,doc.manual??{},
    {...settings,sourceHash,commit,...options});
  const attacks=new Set(['P1.m6.e0','P1.m14.e0','P1.m18.e0']);
  const result=run(calculateV21,{diagnosticNoteIds:[...attacks],dfrDiagnostics:{fullMapAttacks:[...attacks]}});
  const trace=result.decisionTrace;
  save('TEST-002-Decision-Trace.json',{schema:trace.schema,version:trace.version,commit,sourceHash,
    summary:trace.summary,fpa:trace.fpa,attacks:[...attacks].map(id=>({id,decision:trace.decisions[id],
      state:trace.dfr.frames[trace.decisions[id].stateRef],alternatives:trace.hands.R.addressed[id],
      layer:trace.hands.R.decisionLayers.find(row=>row.attackRefs.includes(id))})),
    repeats:trace.hands.R.patternOccurrences.filter(row=>attacks.has(row.at))});
  const probes={observations:{A:'author reports mild practical discomfort on exit 542',
    B:'author preferred retained position and exit 531',C:'author found free transfer comfortable'},
    sourceHash,automatic:diagnostics(doc,result),runs:{}};
  for(const [label,constraint,joint] of [['A-open','A',false],['A','A',true],['B','B',true],['C','C',true]]){
    const diagnosticRequired=diagnosticConstraint(doc,constraint,joint);
    const right=editor.events(doc.score).filter(n=>n.hand==='R');
    const ids=new Set(right.slice(42,55).map(n=>n.id));
    for(const [version,calculate] of [['217',baseline],['218',calculateV21]]){
      const probe=run(calculate,{diagnosticRequired,commit:version==='217'?
        '63b8225d39bb69646863b3712904089a105253df':commit});
      probes.runs[label]??={};
      probes.runs[label][version]={...diagnostics(doc,probe),
        layers:probe.decisionTrace.hands.R.decisionLayers.filter(layer=>layer.attackRefs.some(id=>ids.has(id))),
        unassigned:Object.fromEntries(Object.entries(probe.decisionTrace.decisions).filter(([,row])=>row.selected==null))};
    }
  }
  save('TEST-008.2-Decision-Trace.json',probes);
}
