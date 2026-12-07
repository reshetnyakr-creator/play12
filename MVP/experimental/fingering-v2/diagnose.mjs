import {readFileSync} from 'node:fs';
import editor from '../../editor/core.js';
import {calculateExperimental} from './adapter.mjs';

const [path,...ids] = process.argv.slice(2);
if (!path || !ids.length || ids.length>12) throw Error('Usage: node diagnose.mjs <Main diagnostics JSON> <1–12 note IDs>');
const {document:doc} = JSON.parse(readFileSync(path,'utf8'));
const result = calculateExperimental(editor,doc.score,doc.manual,{diagnosticNoteIds:ids});
const notes = Object.fromEntries(ids.map(id=>[id,{
  assignment:result.details[id]??null,
  trace:result.diagnostics.L.addressed[id]??result.diagnostics.R.addressed[id]??null
}]));
console.log(JSON.stringify({version:result.version,sourceHash:doc.sourceHash,searchStatus:result.search_status,notes},null,2));
