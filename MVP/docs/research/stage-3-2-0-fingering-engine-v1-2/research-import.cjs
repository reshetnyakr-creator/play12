'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const editor=require('../../../editor/core');
const names=['time','no-surprises','clocks','interstellar','saints'];

function element([localName,attrs,textContent,children]){
 const n={localName,textContent,children:children.map(element),getAttribute:k=>attrs[k]??null,hasAttribute:k=>Object.hasOwn(attrs,k)};
 for(const c of n.children)c.parentElement=n;
 n.querySelectorAll=selector=>{
   const all=[];function visit(p){for(const c of p.children){all.push(c);visit(c)}}visit(n);
   const match=(x,s)=>{const m=s.match(/^([\w-]+)(?:\[([^\]]+)\])?$/);return !!(x&&m&&x.localName===m[1]&&(!m[2]||x.hasAttribute(m[2])))};
   return all.filter(x=>selector.split(',').some(sel=>{
    const direct=sel.trim().split(/\s*>\s*/);
    if(direct.length>1)return match(x,direct[1])&&match(x.parentElement,direct[0]);
    const parts=direct[0].split(/\s+/); if(!match(x,parts.pop()))return false;
    let up=x.parentElement;
    while(parts.length){const p=parts.pop();while(up&&!match(up,p))up=up.parentElement;if(!up)return false;up=up.parentElement}
    return true;
   }));
 };
 n.querySelector=s=>n.querySelectorAll(s)[0]??null;
 return n;
}
const dir=process.argv[2], sources=require('/tmp/324.json');

function importScore(source,handMap={'P1:1':'R','P1:2':'L','P2':'L'}){
  const raw=JSON.parse(execFileSync('python',[path.join(__dirname,'research-import.py'),source],{maxBuffer:64*1024*1024}));
  const documentElement=element(raw);
  const previous=global.DOMParser;
  global.DOMParser=class {
    parseFromString(){return {documentElement,querySelector:s=>documentElement.querySelector(s)};}
  };
  try{
    return editor.importXML('<score-partwise/>',handMap);
  }finally{
    if(previous===undefined)delete global.DOMParser;
    else global.DOMParser=previous;
  }
}

function inputSources(manifestPath){
  const entries=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  return Object.fromEntries(names.map(name=>{
    const entry=entries[name];
    if(typeof entry?.path!=='string')throw new Error('Missing source: '+name);
    const source=path.resolve(path.dirname(manifestPath),entry.path);
    if(!fs.statSync(source).isFile())throw new Error('Invalid source: '+name);
    return [name,{...entry,path:source}];
  }));
}

if(require.main===module){
  const [manifest,folder]=process.argv.slice(2);
  const entries=inputSources(path.resolve(manifest));
  if(folder){
    const report={};
    for(const [name,entry] of Object.entries(entries)){
      const start=performance.now();
      const score=importScore(entry.path,entry.handMap);
      const json=JSON.stringify({score});
      fs.writeFileSync(path.join(folder,name+'.json'),json);
      const hash=value=>createHash('sha256').update(value).digest('hex');
      report[name]={sourceSHA256:hash(fs.readFileSync(entry.path)),scoreSHA256:hash(json),importMs:performance.now()-start};
    }
    console.log(JSON.stringify(report));
  }
}

module.exports={importScore};
