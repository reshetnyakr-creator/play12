'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const dir=__dirname;
const root=path.resolve(dir,'../../../..');
const [outFile,rawManifest,baseline]=process.argv.slice(2);
if(!outFile)throw new Error('Usage: node uas.cjs report.json [source-manifest.json baseline-engine.cjs]');
const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'play12-uas-'));
const results=[];
try{
  const run=(id,rootCause,command,args,dependencies=[],env={})=>{
    const failed=dependencies.filter(dep=>results.find(r=>r.id===dep)?.status!=='PASS');
    if(failed.length){results.push({id,status:'BLOCKED',because:failed});return;}
    if(!command){results.push({id,status:'NOT_RUN',rootCause});return;}
    const exec=spawnSync(command,args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,
      env:{...process.env,...env}});
    results.push({id,rootCause,status:exec.status===0?'PASS':'FAIL',exitCode:exec.status,
      stdout:exec.stdout,stderr:exec.stderr||exec.error?.message});
  };
  const node=process.execPath;
  const rel=path.relative(root,dir);
  const js=fs.readdirSync(dir).filter(f=>f.endsWith('.test.cjs')&&f!=='independent-position.test.cjs').map(f=>path.join(rel,f));
  run('node-regression','NODE_TEST_FAILURE','bash',['-c',
    'node --test MVP/tests/*.cjs MVP/docs/research/stage-3-0-{5,6,7,8,9,10}*/*.test.cjs "$@"','uas',...js]);
  run('independent-L2','L2_POSITION_PRIORITY',node,['--test',path.join(dir,'independent-position.test.cjs')]);
  run('python-regression','PYTHON_TEST_FAILURE','python',['-m','unittest','discover','-s','MVP/tests','-p','test*.py'],[],
    {PYTHONDONTWRITEBYTECODE:'1'});
  run('historical-scenarios','HISTORICAL_TEST_FAILURE','bash',['-c',
    'PYTHONDONTWRITEBYTECODE=1 python MVP/docs/research/stage-3-0-3*/test_research.py']);
  run('browser-import','BROWSER_OR_SOURCE_UNAVAILABLE',rawManifest?node:null,
    [path.join(dir,'import-corpus.cjs'),rawManifest?path.resolve(rawManifest):''],[],{SCORE_OUTPUT_DIR:folder});
  run('corpus-comparison','MUSICAL_REGRESSION',baseline?node:null,
    [path.join(dir,'uas-corpus.cjs'),folder,baseline?path.resolve(baseline):''],['browser-import']);
  const defects={};
  for(const r of results)if(r.status==='FAIL')(defects[r.rootCause]??=[]).push(r.id);
  fs.writeFileSync(path.resolve(outFile),JSON.stringify({version:'1.0',defects,results},null,2)+'\n');
  process.exitCode=Object.keys(defects).length?1:0;
}finally{fs.rmSync(folder,{recursive:true,force:true});}
