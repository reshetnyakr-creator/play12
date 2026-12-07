import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import editor from '../../editor/core.js';
import legacy from '../../editor/v12-worker-entry.cjs';
import config from '../../editor/beginner.json' with {type:'json'};
import {calculateExperimental,normalize} from './adapter.mjs';
import {layersFor,structuresFor} from './structures.mjs';

const path = process.argv[2];
if (!path) throw Error('Pass the exported Main diagnostics JSON');
const bytes = readFileSync(path);
const {document:doc,effective} = JSON.parse(bytes);
const ids = editor.events(doc.score).map(n=>n.id);
const fingers = score=>Object.fromEntries(editor.events(score).map(n=>[n.id,n.method.finger]));
const displayed = fingers(effective);
const differences = (a,b)=>ids.filter(id=>(a[id]??null)!==(b[id]??null));
const shiftedScore = delta=>{
  const score = editor.clone(doc.score);
  for (const note of editor.events(score)) note.pitch.midi+=delta;
  return score;
};
const transpositions = [-4,8];
const oldRuntimeMatches = transpositions.map(delta=>({
  delta,differences:differences(legacy.calculateV12(shiftedScore(delta),config,doc.manual).assignments,displayed).length
}));
const run = calculateExperimental(editor,doc.score,doc.manual);
const newDoc = {...doc,run};
const newEffective = fingers(editor.effective(newDoc));
assert.deepEqual(differences(run.assignments,newEffective),[]);
const newRuntimeMatches = transpositions.map(delta=>{
  const runtime = calculateExperimental(editor,shiftedScore(delta),doc.manual);
  editor.setRuntimeFingering(newDoc,runtime);
  return {delta,engine:runtime.version,assigned:runtime.assigned,
    differences:differences(runtime.assignments,fingers(editor.effective(newDoc))).length};
});
editor.setRuntimeFingering(newDoc,null);
assert.deepEqual(differences(run.assignments,fingers(editor.effective(newDoc))),[]);

const chords = [];
const contacts = normalize(editor,doc.score,doc.manual).normalized;
for (const hand of ['L','R']) {
  const layers=layersFor(contacts.filter(c=>c.hand===hand));
  const structures=structuresFor(layers);
  for (const layer of layers) {
    const candidates=structures.chords.get(layer[0].id);
    if (!candidates?.length) continue;
    const ids=layer.map(n=>n.id);
    const primary=candidates[0];
    const attempts=run.diagnostics[hand].libraryDecisions.filter(d=>d.structureId==='chord:'+ids[0]);
    chords.push({hand, at:String(layer[0].start), ids, row:primary.provenance.rowId,
      approved:primary.fingers, previous:ids.map(id=>doc.run.assignments[id]),
      previouslyDisplayed:ids.map(id=>displayed[id]), now:ids.map(id=>run.assignments[id]), attempts});
  }
}
console.log(JSON.stringify({sha256:createHash('sha256').update(bytes).digest('hex'),sourceHash:doc.sourceHash,
  storedVersion:doc.run.version,verifiedVersion:run.version,notes:ids.length,assigned:run.assigned,
  manualLocks:Object.keys(doc.manual).length,oldStoredVsDisplayed:differences(doc.run.assignments,displayed).length,
  oldRuntimeMatches,newStoredVsEffective:differences(run.assignments,newEffective).length,newRuntimeMatches,chords},null,2));
