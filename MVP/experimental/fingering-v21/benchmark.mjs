import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import editor from '../../editor/core.js';
import {calculateExperimental,normalize} from '../fingering-v2/adapter.mjs';
import {calculateV21} from './engine.mjs';

const require=createRequire(import.meta.url);
const digest=x=>createHash('sha256').update(x).digest('hex');
const tally=list=>list.reduce((out,key)=>(out[key]=(out[key]??0)+1,out),{});
const options={beamWidth:Number(process.env.PLAY12_BEAMS??16),maxStates:Number(process.env.PLAY12_MAX_STATES??250000)};
const selected=new Map();
for(const path of process.argv.slice(2)) {
  const bytes=readFileSync(path);
  if(/\.xml$/i.test(path)) {
    globalThis.DOMParser=require(process.env.PLAY12_XML_DOM??'linkedom').DOMParser;
    selected.set('interstellar',{title:'Interstellar Suite',sourceHash:digest(bytes),
      score:editor.importXML(bytes.toString(),{'P1:1':'R','P1:2':'L'}),manual:{},input:'MusicXML reimport'});
    continue;
  }
  for(const doc of JSON.parse(bytes).documents) {
    const key=doc.title.match(/interstellar|creep|clocks|pirate/i)?.[0].toLowerCase();
    if(key&&!selected.has(key)) {
      if(digest(doc.source)!==doc.sourceHash)throw Error('Source hash mismatch '+doc.title);
      selected.set(key,{...doc,input:'Play12 backup'});
    }
  }
}
for(const doc of selected.values()) {
  const canon=normalize(editor,doc.score,doc.manual).normalized;
  const report={title:doc.title,input:doc.input,sourceHash:doc.sourceHash,scoreHash:digest(JSON.stringify(doc.score)),options,versions:[]};
  for(const calculate of [calculateExperimental,calculateV21]) {
    const run=calculate(editor,doc.score,doc.manual,{...options,sourceHash:doc.sourceHash,commit:process.env.PLAY12_COMMIT});
    const metric={version:run.version,ms:Math.round(run.elapsed_ms),status:run.search_status,sourceNotes:run.total,
      sourceAssigned:run.assigned,attacks:canon.length,assigned:canon.filter(c=>run.contactAssignments[c.id]!=null).length,
      lockDisagreements:Object.entries(doc.manual??{}).filter(([id,f])=>run.assignments[id]!==f).map(([id])=>id),
      assignmentHash:digest(JSON.stringify(run.assignments)),reasons:tally(Object.values(run.unassignedReasons)),
      hands:{}};
    for(const [hand,d] of Object.entries(run.diagnostics)) metric.hands[hand]={
      pg:d.groups.length,transitions:tally(d.transitions.map(t=>t.selected.TR)),
      pc:tally(d.transitions.map(t=>t.selected.PC)),library:tally(d.libraryDecisions.map(l=>l.status+':'+l.rank)),
      libraryReasons:tally(d.libraryDecisions.flatMap(l=>l.reasons.map(r=>r.code))),
      structures:d.motorCandidates?tally(d.motorCandidates.map(c=>c.classId)):{chords:d.structures.chords.length,
        arpeggios:d.structures.arpeggios.length,broken:d.structures.brokenChords.length},
      patterns:d.patternOccurrences.length,patternExceptions:d.patternExceptions.length,
      conflicts:run.validation.conflicts.length,
      unknownGeometry:d.decisionLayers?.filter(l=>l.physical.unknown).length??null,
      practical:d.decisionLayers?.filter(l=>l.physical.discomfort).length??null,
      search:d.search};
    report.versions.push(metric);
  }
  console.log(JSON.stringify(report));
}
