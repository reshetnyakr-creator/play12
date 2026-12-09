import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import editor from '../../editor/core.js';
import {calculateV21} from './engine.mjs';

const path=process.argv[2];
if(!path)throw Error('Usage: node trace.mjs <Main diagnostics JSON>');
const input=JSON.parse(readFileSync(path,'utf8'));
const doc=input.document??input;
if(!doc.score)throw Error('Missing document score');
const sourceHash=typeof doc.source==='string'?
  createHash('sha256').update(doc.source).digest('hex'):null;
if(sourceHash&&doc.sourceHash&&sourceHash!==doc.sourceHash)throw Error('Source hash mismatch');
const run=calculateV21(editor,doc.score,doc.manual,{sourceHash,commit:process.env.PLAY12_COMMIT??null});
console.log(JSON.stringify(run.decisionTrace));
