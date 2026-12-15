import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import editor from '../../../editor/core.js';
import {calculateV3} from '../engine.mjs';
import {calculateV21} from '../../fingering-v21/engine.mjs';

const [version,query,...paths]=process.argv.slice(2);
const hash=value=>createHash('sha256').update(value).digest('hex');
const doc=paths.flatMap(file=>{
  const data=JSON.parse(readFileSync(file));
  return data.documents??[data];
}).find(candidate=>candidate.title.toLowerCase().includes(query.toLowerCase()));
if(!doc||doc.source&&hash(doc.source)!==doc.sourceHash)throw Error('Missing source or hash mismatch');
const options={beamWidth:16,maxStates:250000,budgetPortions:[250000,250000,250000],sourceHash:doc.sourceHash};
const calculate=version==='218'?calculateV21:calculateV3;
const result=calculate(editor,doc.score,doc.manual??{},options);
const trace=result.decisionTrace;
const payload={version,title:doc.title,summary:trace.summary,libraries:trace.libraries,profile:trace.profile,
  sourceHash:doc.sourceHash,scoreHash:hash(JSON.stringify(doc.score)),locksHash:hash(JSON.stringify(doc.manual??{})),
  options,ms:result.elapsed_ms,rssMiB:process.resourceUsage().maxRSS/1024,validation:result.validation,
  omitted:Object.entries(result.contactAssignments).filter(([,finger])=>finger==null)
    .map(([id])=>[id,result.details[id]?.reasonCode]),
  hands:Object.fromEntries(Object.entries(trace.hands).map(([hand,data])=>[hand,data.search]))};
if(process.env.PLAY12_COMPLIANCE_TRACE)writeFileSync(process.env.PLAY12_COMPLIANCE_TRACE,JSON.stringify(trace));
console.log(JSON.stringify(payload));
