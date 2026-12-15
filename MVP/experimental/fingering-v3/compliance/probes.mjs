import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const [root,mutation='none']=process.argv.slice(2);
const mutations={
 T06:['candidates.mjs','return finger===prior.finger;','return true;'],
 T07:['candidates.mjs','return Math.abs(interval)>2||finger===','return true||finger==='],
 T15:['routes.mjs','if(pattern&&!record(repeatKey(pattern),slot,n.finger))return null;','if(false)return null;'],
 T17:['routes.mjs','direction:sameHorizon?(selected||libraryDirection||center||0):0','direction:sameHorizon?(libraryDirection||center||0):0']
};
registerHooks({load(url,context,next){
 const output=next(url,context);
 if(!url.includes('/fingering-v3/')||!url.endsWith('.mjs'))return output;
 let text=output.source.toString();
 const change=mutations[mutation];
 if(change&&url.endsWith('/'+change[0])){
  assert.equal(text.split(change[1]).length,2,'mutation anchor');
  text=text.replace(change[1],change[2]);
 }
 if(url.endsWith('/routes.mjs'))text+='\nexport {binds,compare,frontierKey,keepFrontier};';
 return {...output,source:text};
}});
const imp=p=>import(pathToFileURL(resolve(root,'MVP/experimental',p)).href);
const {placements}=await imp('fingering-v3/candidates.mjs');
const {binds,compare,frontierKey,keepFrontier}=await imp('fingering-v3/routes.mjs');
const frame={maps:[]},position={id:'p'},fingers=[1,2,3,4,5];
function* words(length,prefix=[]){
 if(prefix.length===length)yield prefix;
 else for(const f of fingers)yield* words(length,[...prefix,f]);
}
function generate(pitches,type,hand){
 const notes=pitches.map((key,i)=>({id:'n'+i,key,hand}));
 const brick={id:'b',type,notes,templates:[]};
 const slots=new Map(notes.map((n,i)=>[n.id,{brick,i}]));
 let paths=[{fingers:[],lanes:new Map(),position}];
 for(const n of notes){
  paths=paths.flatMap(state=>[...placements([n],slots,state,[],position,frame,{},new Map(),()=>{})]
   .map(x=>({fingers:[...state.fingers,x.records[0].finger],lanes:x.lanes,position})));
 }
 return paths.map(x=>x.fingers.join('')).sort();
}
function oracle(pitches,type,hand){
 return [...words(pitches.length)].filter(path=>pitches.every((p,i)=>{
  if(i===0)return true;
  if(type==='MS01'||p===pitches[i-1])return path[i]===path[i-1];
  const delta=p-pitches[i-1];
  return Math.abs(delta)>2||path[i]-path[i-1]===Math.sign(delta)*(hand==='R'?1:-1);
 })).map(path=>path.join('')).sort();
}
const controls={
 T06:()=>{for(const h of ['L','R'])assert.deepEqual(generate([60,60,60],'MS01',h),oracle([60,60,60],'MS01',h));},
 T07:()=>{for(const h of ['L','R'])for(const p of [[60,61,63],[63,62,60],[60,62,64,62]])assert.deepEqual(generate(p,'MS04',h),oracle(p,'MS04',h));},
 T15:()=>{
  const pattern={key:'abc',phase:0}, constraints={last:new Map([['abc#0',2]])};
  for(const [a,b] of words(2)){
   const remembered=binds({patterns:new Map()},pattern,[{id:'a',finger:a}],constraints,0);
   assert(remembered?.has('abc#0'));
   assert.equal(binds({patterns:remembered},pattern,[{id:'b',finger:b}],constraints,2)!==null,a===b);
  }
 },
 T17:()=>{
  const candidate=(id,k01,k02,open=false)=>({id,state:{center:0},libraryForms:[],evidence:{scope:['n1','n2'],open,facts:[
   {id:'comfort',criteria:['K01'],source:'fixture',value:k01},
   {id:'simple',criteria:['K02'],source:'fixture',value:k02}
  ]}});
  const a=candidate('a',0,0),b=candidate('b',1,0);
  assert.equal(compare(a,b,{}).direction,1);
  assert.equal(compare(b,a,{}).direction,-1);
  assert.equal(compare(a,candidate('simpler',0,1),{}).direction,1);
  assert.equal(compare(a,candidate('c',0,0),{}).direction,0);
  assert.equal(compare(candidate('d',0,1),b,{}).direction,0);
 }
};
if(mutation!=='none'){
 controls[mutation]();
 console.log(mutation,'mutation survived');
}else{
 for(const [id,test] of Object.entries(controls)){test();console.log(id,'PASS baseline');}
 const options={libraryForms:[],evidence:{scope:['a','b'],facts:[],open:false},state:{center:0}};
 const primary={...options,id:'p',libraryForms:[{brickId:'b',rank:0}],libraryRank:1};
 const alternative={...options,id:'a',libraryForms:[{brickId:'b',rank:1}],libraryRank:0};
 const calculated={...options,id:'c',libraryForms:[{brickId:'b',rank:null}],libraryRank:0};
 assert.equal(compare(primary,alternative,{}).direction,1);
 const fallback=compare(alternative,calculated,{});
 assert.equal(fallback.direction,1);
 const split={...alternative,libraryForms:[{brickId:'other',attackIds:['a','b'],rank:2}]};
 const unsplit={...primary,libraryForms:[{brickId:'unrelated',attackIds:['a','b'],rank:1}]};
 assert.equal(compare(unsplit,split,{}).direction,1);
 assert.equal(compare(split,unsplit,{}).direction,-1);
 assert.equal(compare(unsplit,{...split,coverageSignature:'different'},{}).direction,0);

 console.log('G08 alternative rank 1 vs calculation',JSON.stringify(fallback));
 const s={records:[],active:[],shape:[],lanes:new Map(),patterns:new Map()};
 assert.notEqual(frontierKey({...s,preparation:{goal:'x'}}),frontierKey({...s,preparation:{goal:'y'}}));
 assert.notEqual(frontierKey({...s,prev:{quality:{sameFingerRelocation:1}}}),frontierKey({...s,prev:{quality:{sameFingerRelocation:0}}}));
 assert.notEqual(frontierKey(s),frontierKey({...s,patterns:new Map([['x',[2]]])}));
 console.log('G10 distinct preparation, evidence, and FE10 bindings have distinct keys');
 const ordered=[{...s,id:'short'},{...s,id:'only-completing'}];
 const exact=ordered.filter(x=>x.id==='only-completing');
 assert.equal(exact.length,1);
 assert.equal(keepFrontier(ordered,1).includes(exact[0]),false);
 console.log('V06 beam witness: exact completion dropped by width 1');
}
