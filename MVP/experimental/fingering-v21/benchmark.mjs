import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import editor from '../../editor/core.js';
import {calculateExperimental} from '../fingering-v2/adapter.mjs';
import {calculateV21} from './engine.mjs';

const require=createRequire(import.meta.url);
const digest=x=>createHash('sha256').update(x).digest('hex');
const tally=list=>list.reduce((out,key)=>(out[key]=(out[key]??0)+1,out),{});
const options={beamWidth:Number(process.env.PLAY12_BEAMS??16),maxStates:Number(process.env.PLAY12_MAX_STATES??250000)};
if(process.env.PLAY12_DFR_MODE) options.dfrMode=process.env.PLAY12_DFR_MODE;
if(process.env.PLAY12_BUDGET_PORTIONS) options.budgetPortions=process.env.PLAY12_BUDGET_PORTIONS.split(',').map(Number);
const target=process.env.PLAY12_ENGINE_PATH
  ? (await import(pathToFileURL(process.env.PLAY12_ENGINE_PATH))).calculateV21 : calculateV21;
const traceDir=process.env.PLAY12_TRACE_DIR;
if(traceDir) mkdirSync(traceDir,{recursive:true});
if(process.env.PLAY12_REIMPORT_LEGACY || process.argv.slice(2).some(path=>/\.xml$/i.test(path)))
  globalThis.DOMParser=require(process.env.PLAY12_XML_DOM??'linkedom').DOMParser;
const selected=new Map();
for(const path of process.argv.slice(2)) {
  const bytes=readFileSync(path);
  if(/\.xml$/i.test(path)) {
    selected.set('interstellar',{title:'Interstellar Suite',sourceHash:digest(bytes),
      score:editor.importXML(bytes.toString(),{'P1:1':'R','P1:2':'L'}),manual:{},input:'MusicXML reimport'});
    continue;
  }
  for(const doc of JSON.parse(bytes).documents) {
    const key=doc.title.match(/interstellar|creep|clocks|pirate|happy birthday/i)?.[0].toLowerCase();
    if(key&&!selected.has(key)) {
      if(digest(doc.source)!==doc.sourceHash)throw Error('Source hash mismatch '+doc.title);
      selected.set(key,{...doc,input:'Play12 backup'});
    }
  }
}
for(const doc of selected.values()) {
  const report={title:doc.title,input:doc.input,sourceHash:doc.sourceHash,scoreHash:digest(JSON.stringify(doc.score)),options,versions:[]};
  for(const calculate of process.env.PLAY12_ONLY_V21 ? [target] : [calculateExperimental,target]) {
    const run=calculate(editor,doc.score,doc.manual,{...options,sourceHash:doc.sourceHash,commit:process.env.PLAY12_COMMIT,
      ...(process.env.PLAY12_REIMPORT_LEGACY&&calculate===target&&doc.input==='Play12 backup'?{sourceMusicXML:doc.source}:{})});
    const canon=run.contacts;
    const metric={version:run.version,ms:Math.round(run.elapsed_ms),status:run.search_status,sourceNotes:run.total,
      sourceAssigned:run.assigned,attacks:canon.length,assigned:canon.filter(c=>run.contactAssignments[c.id]!=null).length,
      lockDisagreements:Object.entries(doc.manual??{}).filter(([id,f])=>run.assignments[id]!==f).map(([id])=>id),
      assignmentHash:digest(JSON.stringify(run.assignments)),reasons:tally(Object.values(run.unassignedReasons)),
      canonicalReasons:tally(canon.filter(c=>run.contactAssignments[c.id]==null).map(c=>run.details[c.id].reasonCode)),
      canonicalLockOmissions:canon.filter(c=>c.lock!=null&&run.contactAssignments[c.id]==null).map(c=>c.id),
      canonicalLockViolations:canon.filter(c=>c.lock!=null&&run.contactAssignments[c.id]!=null&&run.contactAssignments[c.id]!==c.lock).map(c=>c.id),
      hands:{},...(run.decisionTrace?.fpa?{fpa:run.decisionTrace.fpa}: {})};
    if(process.env.PLAY12_ASSIGNMENT_DETAILS) metric.assignments=run.contactAssignments;
    if (run.decisionTrace?.dfr) {
      metric.dfr=run.decisionTrace.dfr.metrics;
      if(run.decisionTrace.dfr.mode) metric.dfrMode=run.decisionTrace.dfr.mode;
      if(run.decisionTrace.dfr.usage) metric.dfrUsage=run.decisionTrace.dfr.usage;
    }
    for(const [hand,d] of Object.entries(run.diagnostics)) {
      const signatures=new Map();
      for(const row of d.patternOccurrences) {
        const key=row.key+'#'+row.phase;
        if(!signatures.has(key))signatures.set(key,new Set());
        signatures.get(key).add(row.signature);
      }
      metric.hands[hand]={
      pg:d.groups.length,transitions:tally(d.transitions.map(t=>t.selected.TR)),
      pc:tally(d.transitions.map(t=>t.selected.PC)),library:tally(d.libraryDecisions.map(l=>l.status+':'+l.rank)),
      libraryReasons:tally(d.libraryDecisions.flatMap(l=>l.reasons.map(r=>r.code))),
      structures:d.motorCandidates?tally(d.motorCandidates.map(c=>c.classId)):{chords:d.structures.chords.length,
        arpeggios:d.structures.arpeggios.length,broken:d.structures.brokenChords.length},
      patterns:d.patternOccurrences.length,patternExceptions:d.patternExceptions.length,
      conflicts:run.validation.conflicts.length,
      unknownGeometry:d.decisionLayers?.filter(l=>l.physical.unknown).length??null,
      practical:d.decisionLayers?.filter(l=>l.physical.discomfort).length??null,
      repeatSignatureViolations:[...signatures.values()].filter(values=>values.size>1).length,
      search:d.search,
      recovery:d.recovery&&{...d.recovery,events:d.recovery.events.map(({candidates,tested,checkpoint,...event})=>({
        ...event,...(candidates?{candidateCount:candidates.length}:{})
      }))}};
    }
    if(traceDir&&run.decisionTrace) {
      const trace=run.decisionTrace;
      const hands=Object.fromEntries(Object.entries(trace.hands).map(([hand,d])=>[hand,{
        search:d.search,recovery:d.recovery,
        controlLayers:d.decisionLayers.filter(l=>l.attackRefs.some(id=>['P1.m77.e9','P1.m179.e2'].includes(id)))
      }]));
      const omissions=Object.fromEntries(Object.entries(trace.attacks).filter(([,at])=>at.assignment==null)
        .map(([id,at])=>[id,{...at,...trace.decisions[id]}]));
      const controlIds=new Set(['P1.m250.e0','P1.m250.e1','P1.m250.e2','P1.m250.e3','P1.m250.e4','P1.m250.e5','P1.m250.e6']);
      const controlDecisions=Object.fromEntries(Object.entries(trace.decisions).filter(([id])=>controlIds.has(id)));
      const controlPattern=trace.hands.R.patternOccurrences.find(row=>row.at==='P1.m250.e4')?.key;
      const patternOccurrences=controlPattern?trace.hands.R.patternOccurrences.filter(row=>row.key===controlPattern):[];
      writeFileSync(join(traceDir,doc.title.replace(/[^a-z0-9]+/gi,'-')+'.json'),JSON.stringify({
        schema:trace.schema,version:trace.version,sourceHash:doc.sourceHash,policy:trace.policy,summary:trace.summary,hands,sourceRepair:trace.sourceRepair,
        sourceIssues:trace.sourceIssues,omissions,controlDecisions,patternOccurrences
      },null,2)+'\n');
    }
    report.versions.push(metric);
  }
  console.log(JSON.stringify(report));
}
