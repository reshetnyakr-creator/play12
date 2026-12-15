const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {resolve}=require('node:path');
const [source,title,...paths]=process.argv.slice(2);
require(resolve(source,'fingering-v12.bundle.js'));
const hash=value=>createHash('sha256').update(value).digest('hex');
const doc=paths.flatMap(path=>{const d=JSON.parse(readFileSync(path));return d.documents??[d]}).find(x=>x.title.toLowerCase().includes(title.toLowerCase()));
if(!doc)throw Error('No source: '+title);
if(doc.source&&hash(doc.source)!==doc.sourceHash)throw Error('Wrong source hash');
const config=JSON.parse(readFileSync(resolve(source,'beginner.json')));
const r=globalThis.Play12FingeringV12.calculateV12(doc.score,config,doc.manual??{});
console.log(JSON.stringify({title:doc.title,sourceHash:doc.sourceHash,scoreHash:hash(JSON.stringify(doc.score)),manualHash:hash(JSON.stringify(doc.manual??{})),version:r.version,
 assigned:r.assigned,total:r.total,canonical:Object.values(r.contactAssignments).filter(f=>f!=null).length,
 canonicalTotal:r.contacts.length,status:r.search_status,ms:r.elapsed_ms,validation:r.validation,unassignedReasons:r.unassignedReasons,
 profile:{id:config.id,version:config.version,search:config.search,hash:hash(JSON.stringify(config))}}));
