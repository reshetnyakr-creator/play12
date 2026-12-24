import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import editor from '../../editor/core.js';
import {calculateV3} from './engine.mjs';

const [path,output,experimentalMode='D',budget='250000']=process.argv.slice(2);
if(!path||!output||!['A','B','C','D'].includes(experimentalMode)||!Number.isSafeInteger(Number(budget)))
  throw Error('Usage: node implementation-study.mjs input.musicxml report.json A|B|C|D [budget per hand]');
const {DOMParser}=await import(process.env.PLAY12_XML_DOM??'linkedom');
globalThis.DOMParser=DOMParser;
const xml=readFileSync(path,'utf8'), mapping={};
for(const part of editor.parseMusicXML(xml).querySelectorAll('part')){
  const id=part.getAttribute('id');
  const staves=new Set([...part.querySelectorAll('note')].map(n=>n.querySelector('staff')?.textContent.trim()||'1'));
  for(const staff of staves){
    const clef=[...part.querySelectorAll('clef')].find(c=>(c.getAttribute('number')||'1')===staff);
    const sign=clef?.querySelector('sign')?.textContent.trim();
    const hand=staves.has('1')&&staves.has('2')?(staff==='1'?'R':staff==='2'?'L':null):sign==='F'?'L':sign==='G'?'R':null;
    if(!hand)throw Error('Unknown hand in '+id+':'+staff);
    mapping[id+':'+staff]=hand;
  }
}
const score=editor.importXML(xml,mapping);
const hash=v=>createHash('sha256').update(v).digest('hex');
const commit=process.env.PLAY12_COMMIT??execFileSync('git',['-C',fileURLToPath(new URL('.',import.meta.url)),'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const start=process.cpuUsage();
const run=calculateV3(editor,score,{}, {experimentalMode,fullTrace:true,maxStates:Number(budget),
  sourceHash:hash(xml),scoreHash:hash(JSON.stringify(score)),commit});
const trace=run.decisionTrace;
writeFileSync(output,JSON.stringify(trace));
console.log(JSON.stringify({file:path,mode:experimentalMode,durationMs:run.elapsed_ms,cpu:process.cpuUsage(start),
  rssMiB:process.resourceUsage().maxRSS/1024,summary:trace.summary,
  hands:Object.fromEntries(Object.entries(trace.hands).map(([h,v])=>[h,v.search]))}));
