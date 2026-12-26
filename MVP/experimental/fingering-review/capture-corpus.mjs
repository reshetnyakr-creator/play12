import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {basename,join} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {baseline,identity} from './model.mjs';

const [primaryHtml,priorRegression,priorInterstellar,out,...scores]=process.argv.slice(2);
if(scores.length!==6)throw Error('Provide Happy Birthday, Clocks, Believer, Pirate, Creep and Interstellar in order');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const portable=process.env.CHROMIUM_MODULE?(await import(process.env.CHROMIUM_MODULE)).default:null;
const browser=await chromium.launch(portable?{executablePath:await portable.executablePath(),args:portable.args}:{});
const manifest=[];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const original=JSON.parse(readFileSync(priorInterstellar));
const prior=JSON.parse(readFileSync(priorRegression));
const stable=value=>JSON.parse(JSON.stringify(value,(k,v)=>k==='elapsedMs'?undefined:v));
const directory=out;
mkdirSync(directory,{recursive:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:850}});
  const suite=[
    ['happy','Happy Birthday',64,64],['clocks','Clocks',145,145],['believer','Believer',247,247],
    ['pirate','He’s a Pirate',270,185],['creep','Creep',730,730],['interstellar','Interstellar',2486,2414]
  ];
  for(const [index,[id,title,num,count]] of suite.entries()){
    const file=scores[index],source=readFileSync(file,'utf8');
    assert.equal(sha(source),index===5?original.context.sourceMusicXMLSha256:prior.find(row=>row.source===basename(file)).sha256);
    await page.goto(pathToFileURL(primaryHtml).href);
    await page.locator('#file').setInputFiles(file);
    await page.locator('#run').click();
    await page.waitForFunction(()=>document.querySelector('#principalSummary').textContent.includes('назначено'),null,{timeout:90000});
    const report=await page.evaluate(()=>({
      source:fileName,track:track.label,profile:structuredClone(profile),notesFingerprint:score.warnings,
      experimentalWeights:usedWeights,repeats:data.reps,noteStructures:msReport,transitions:trReport,
      primary:primaryResult,audit:primaryAudit
    }));
    assert.equal(report.primary.attacks.length,num);
    assert.equal(report.audit.summary.assigned,count);
    assert.equal(report.primary.hand,'R');
    if(index===5){
      assert.deepEqual(stable(report.primary),stable(original.primary));
      assert.deepEqual(stable(report.audit),stable(original.audit));
    }
    const pack={format:'play12-review-reference/1',origin:baseline,title,sourceHash:sha(source),source,
      trackId:report.noteStructures.trackId,report};
    pack.identity=await identity(pack);
    writeFileSync(join(directory,id+'.json'),JSON.stringify(pack));
    manifest.push({id,title,source:basename(file),count:num,assigned:count,sourceHash:pack.sourceHash,identity:pack.identity,hands:{R:id+'.json'}});
    console.log('PASS',title,num,count,pack.trackId,pack.identity);
  }
  writeFileSync(join(directory,'manifest.json'),JSON.stringify(manifest,null,2));
}finally{await browser.close();}
