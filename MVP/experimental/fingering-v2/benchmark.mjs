import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import editor from '../../editor/core.js';
import legacy from '../../editor/v12-worker-entry.cjs';
import cfg from '../../editor/beginner.json' with {type:'json'};
import {calculateExperimental,normalize,validateResults} from './adapter.mjs';
import {authorHand,isFinger,assessPose} from './model.mjs';
import {layersFor,patternsFor,structuresFor} from './structures.mjs';
const require = createRequire(import.meta.url);
const incumbentInternals = require('../../docs/research/stage-3-2-0-fingering-engine-v1-2/engine.cjs');
const sha = value=>createHash('sha256').update(value).digest('hex');
const tally = values=>Object.fromEntries([...new Set(values)].map(value=>[value,values.filter(x=>x===value).length]));
const files = process.argv.slice(2);
if (!files.length) throw Error('Provide Play12 backup files and optionally the Interstellar MusicXML');
const inputs = [];
for (const path of files) {
  const bytes = readFileSync(path);
  if (/\.xml$/i.test(path)) {
    const {DOMParser} = require(process.env.PLAY12_XML_DOM || 'linkedom');
    globalThis.DOMParser = DOMParser;
    const source = bytes.toString('utf8');
    inputs.push({title:'Interstellar Suite',source,sourceHash:sha(bytes),fileHash:sha(bytes),input:'MusicXML reimport',
      score:editor.importXML(source,{'P1:1':'R','P1:2':'L'}), manual:{}});
    continue;
  }
  const backup = JSON.parse(bytes);
  if (!['play12-editor-backup','play12-main-backup'].includes(backup.format)) throw Error('Expected editor backup');
  for (const doc of backup.documents) {
    if (!/interstellar|creep|clocks|pirate/i.test(doc.title)) continue;
    if (typeof doc.source==='string' && sha(doc.source)!==doc.sourceHash) throw Error('Source hash mismatch '+doc.title);
    inputs.push({...doc,fileHash:sha(bytes),input:'Play12 editor backup'});
  }
}

function review(run, notes, contacts, patterns, recognition, locks) {
  const fingerAt = contact => {
    const values=[...new Set(contact.ids.map(id=>run.assignments[id]).filter(isFinger))];
    return values.length===1 ? values[0] : null;
  };
  const rows=contacts.map(contact=>({contact,finger:fingerAt(contact)}));
  const assessed=validateResults(rows,authorHand);
  const layers=layersFor(contacts).map(layer=>layer.map(contact=>({...contact,finger:fingerAt(contact)})));
  let active=[];
  let unknownPoseLayers=0;
  for (const layer of layers) {
    active=active.filter(c=>c.end.cmp(layer[0].start)>0);
    const attacks=layer.filter(c=>isFinger(c.finger));
    active.push(...attacks);
    if (attacks.length && assessPose(layer[0].hand,active,authorHand).unknown) unknownPoseLayers++;
  }
  const lockDifferences=notes.filter(n=>isFinger(locks[n.id]) && run.assignments[n.id]!==locks[n.id]).map(n=>n.id);
  const patternGroups = new Map();
  for (const {key,layer,phase} of patterns) {
    const signature=layer.map(fingerAt).join('/');
    const id=key+'#'+phase;
    if (!patternGroups.has(id)) patternGroups.set(id,new Set());
    patternGroups.get(id).add(signature);
  }
  const contactCompleteness=rows.filter(r=>r.finger!=null).length;
  return {assigned:notes.filter(n=>isFinger(run.assignments[n.id])).length, attacksAssigned:contactCompleteness,
    conflicts:tally(assessed.map(c=>c.code)), unknownPoseLayers, unknown:run.details ?
      notes.filter(n=>run.details[n.id]?.confidence==='UNKNOWN').length : null,
    distinctPatternSolutions:tally([...patternGroups.values()].map(s=>s.size)),
    manualLocks:notes.filter(n=>isFinger(locks[n.id])).length,lockDifferences,
    chordMatches:recognition.chordMatches,arpeggio3:recognition.arpeggio3,
    arpeggio4Plus:recognition.arpeggio4Plus,arpeggio7Plus:recognition.arpeggio7Plus,
    longestArpeggio:recognition.longestArpeggio,
    missing:tally(notes.filter(n=>!isFinger(run.assignments[n.id])).map(n=>run.unassignedReasons[n.id]??'NOT_REPORTED'))};
}

const referenceModule=process.env.PLAY12_FE201;
const previous=referenceModule ? (await import(referenceModule)).calculateExperimental : null;
const requestedWidths=(process.env.PLAY12_BEAMS??'32').split(',').map(Number);
const requestedLimit=process.env.PLAY12_MAX_STATES==null?undefined:Number(process.env.PLAY12_MAX_STATES);
const selected = new Map();
for (const doc of inputs) {
  const key = doc.title.match(/interstellar|creep|clocks|pirate/i)[0].toLowerCase();
  if (!selected.has(key)) selected.set(key,doc);
}
for (const doc of selected.values()) {
  const locks=doc.manual??{};
  process.stderr.write('Comparing '+doc.title+'\n');
  const before=JSON.stringify(doc.score);
  const common=normalize(editor,doc.score,locks);
  const incumbent=legacy.calculateV12(doc.score,cfg,locks);
  const native=incumbentInternals.run(incumbentInternals.snapshot(doc.score,{profile:cfg,manual:locks}));
  if (Object.entries(native.assignments).some(([id,assignment])=>assignment.finger!==incumbent.assignments[id]))
    throw Error('Legacy native diagnostics do not match worker assignments');
  const result={title:doc.title,input:doc.input,fileHash:doc.fileHash,sourceHash:doc.sourceHash,scoreHash:sha(before),
    legacy:{ms:Math.round(incumbent.elapsed_ms),reportedTotal:incumbent.total,status:incumbent.search_status},experiments:[]};
  const reference={};
  for (const hand of ['L','R']) {
    const notes=editor.events(doc.score).filter(n=>n.hand===hand);
    const contacts=common.normalized.filter(c=>c.hand===hand);
    const layers=layersFor(contacts);
    const patterns=[...patternsFor(layers)].map(([i,p])=>({...p,layer:layers[i]}));
    const structures=structuresFor(layers);
    const lengths=structures.arps.map(a=>a.length);
    const recognition={chordMatches:[...structures.chords.values()].filter(x=>x.length).length,
      arpeggio3:lengths.filter(n=>n===3).length,arpeggio4Plus:lengths.filter(n=>n>=4).length,
      arpeggio7Plus:lengths.filter(n=>n>=7).length,longestArpeggio:Math.max(0,...lengths)};
    reference[hand]={notes,contacts,patterns,recognition};
    result.legacy[hand]={notes:notes.length,attacks:contacts.length,...review(incumbent,notes,contacts,patterns,recognition,locks),
      executionGroups:native.executionGroups.filter(g=>g.hand===hand).length,
      positionLayers:native.positions.filter(p=>p.hand===hand).length, PC:null,TR:null};
  }
  for (const engine of [previous,calculateExperimental].filter(Boolean)) for (const beamWidth of requestedWidths) {
    const run=engine(editor,doc.score,locks,{beamWidth,maxStates:requestedLimit});
    process.stderr.write(run.version+' beam '+beamWidth+' '+run.search_status+'\n');
    const summary={version:run.version,beamWidth,maxStates:requestedLimit??1000000,ms:Math.round(run.elapsed_ms),status:run.search_status,assignmentHash:sha(JSON.stringify(run.assignments))};
    const examples={better:[],worse:[],different:[]};
    for (const [hand,{notes,contacts,patterns,recognition}] of Object.entries(reference)) {
      const diag=run.diagnostics[hand];
      summary[hand]={...review(run,notes,contacts,patterns,recognition,locks),groups:diag.groups.length,
        transitionChoices:tally(diag.transitions.map(t=>t.selected.TR)),positionChanges:tally(diag.transitions.map(t=>t.selected.PC)),
        transitionEvidence:tally(diag.transitions.map(t=>t.selected.applicability)),patternExceptions:diag.patternExceptions.length,
        brokenChords:diag.structures.brokenChords?.length??0,
        continuousArpeggios:diag.structures.arpeggios.filter(a=>a.continuous).length,
        librarySelections:tally(diag.libraryDecisions.filter(d=>d.status==='APPLIED').map(d=>
          (d.kind??d.structureId.split(':')[0])+':'+(d.rank===0?'primary':'alternate'))),
        libraryDecisions:tally(diag.libraryDecisions?.map(d=>d.status)??[]),
        libraryRejectionReasons:tally(diag.libraryDecisions?.filter(d=>d.status==='REJECTED').flatMap(d=>d.reasons.map(reason=>reason.code))??[]),
        evidence:tally(notes.filter(n=>run.details[n.id]?.finger).map(n=>run.details[n.id].evidence?.kind)),search:diag.search};
      for (const n of notes) {
        const a=incumbent.assignments[n.id]??null,b=run.assignments[n.id]??null;
        if (a===b) continue;
        const key=a==null?'better':b==null?'worse':'different';
        if (examples[key].length<4) examples[key].push({id:n.id,hand,from:a,to:b,reason:run.details[n.id]?.reasonCode});
      }
    }
    summary.examples=examples;
    if (JSON.stringify(doc.score)!==before) throw Error('Music data mutated');
    result.experiments.push(summary);
  }
  console.log(JSON.stringify(result));
}
