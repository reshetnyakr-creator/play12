'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const dir=__dirname;
const root=path.resolve(dir,'../../../..');
const [outFile,rawManifest,baseline]=process.argv.slice(2);
if(!outFile)throw new Error('Usage: node uas.cjs report.json [source-manifest.json baseline-engine.cjs]');
const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'play12-uas-'));
const results=[];
async function main(){try{
  const run=async (id,rootCause,command,args,dependencies=[],env={})=>{
    const failed=dependencies.filter(dep=>results.find(r=>r.id===dep)?.status!=='PASS');
    if(failed.length){results.push({id,status:'BLOCKED',because:failed});return;}
    if(!command){results.push({id,status:'NOT_RUN',rootCause});return;}
    const start=performance.now();
    const exec=await new Promise(resolve=>execFile(command,args,{cwd:root,encoding:'utf8',
      maxBuffer:32*1024*1024,env:{...process.env,...env}},
      (error,stdout,stderr)=>resolve({status:error?(error.code??null):0,stdout,stderr,error})));
    results.push({id,rootCause,status:exec.status===0?'PASS':'FAIL',exitCode:exec.status,
      ms:performance.now()-start,stdout:exec.stdout,stderr:exec.stderr||exec.error?.message});
  };
  const node=process.execPath;
  const rel=path.relative(root,dir);
  const js=fs.readdirSync(dir).filter(f=>f.endsWith('.test.cjs')&&f!=='independent-position.test.cjs').map(f=>path.join(rel,f));
  const manifest=rawManifest?path.resolve(rawManifest):null;
  const inputs=run('source-integrity','SOURCE_FILES_UNAVAILABLE',manifest?node:null,
    [path.join(dir,'research-import.cjs'),manifest]);
  const nodeRegression=run('node-regression','NODE_TEST_FAILURE','bash',['-c',
    'node --test MVP/tests/*.cjs MVP/docs/research/stage-3-0-{5,6,7,8,9,10}*/*.test.cjs "$@"','uas',...js]);
  const pythonRegression=run('python-regression','PYTHON_TEST_FAILURE','python',
    ['-m','unittest','discover','-s','MVP/tests','-p','test*.py'],[],{PYTHONDONTWRITEBYTECODE:'1'});
  const historical=run('historical-scenarios','HISTORICAL_TEST_FAILURE','bash',['-c',
    'PYTHONDONTWRITEBYTECODE=1 python MVP/docs/research/stage-3-0-3*/test_research.py']);
  const priority=run('independent-L2','L2_POSITION_PRIORITY',node,['--test',path.join(dir,'independent-position.test.cjs')]);
  await inputs;
  await run('research-import','RESEARCH_IMPORT_FAILURE',node,
    [path.join(dir,'research-import.cjs'),manifest,folder],['source-integrity']);
  await run('corpus-comparison','MUSICAL_REGRESSION',baseline?node:null,
    [path.join(dir,'uas-corpus.cjs'),folder,baseline?path.resolve(baseline):''],['research-import']);
  await Promise.all([nodeRegression,pythonRegression,historical,priority]);
  const matrix=fs.readFileSync(path.join(dir,'10_Contract_Matrix.md'),'utf8');
  const contracts=matrix.split('\n').filter(line=>/^\| [TMA]\d{2} \|/.test(line));
  const open=contracts.filter(line=>line.includes('Открыто')||line.includes('Частично'))
    .map(line=>line.split('|')[1].trim());
  results.push({id:'contract-coverage',rootCause:'INCOMPLETE_CONTRACT_COVERAGE',
    status:contracts.length===126&&!open.length?'PASS':'FAIL',total:contracts.length,open});
  results.push({id:'browser-import',status:'OUT_OF_SCOPE'});
  const defects={};
  for(const r of results)if(r.status==='FAIL')(defects[r.rootCause]??=[]).push(r.id);
  const ready=results.every(r=>['PASS','OUT_OF_SCOPE'].includes(r.status));
  fs.writeFileSync(path.resolve(outFile),JSON.stringify({version:'1.0',ready,defects,results},null,2)+'\n');
  process.exitCode=ready?0:1;
}finally{fs.rmSync(folder,{recursive:true,force:true});}}

main().catch(error=>{console.error(error);process.exitCode=1;});
