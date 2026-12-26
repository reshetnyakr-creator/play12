import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {basename,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const [baseline,html,score,replay,out,...corpus]=process.argv.slice(2);
if(!out)throw Error('Usage: node browser-hold-special-verification.mjs baseline.html trial.html Interstellar.xml replay.json output-report.json [other.musicxml...]');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const portable=process.env.CHROMIUM_MODULE?(await import(process.env.CHROMIUM_MODULE)).default:null;
const browser=await chromium.launch(portable?{executablePath:await portable.executablePath(),args:portable.args}:
  process.env.PLAY12_CHROMIUM?{executablePath:process.env.PLAY12_CHROMIUM}:{});
const rows=[];
const stable=value=>JSON.parse(JSON.stringify(value,(k,v)=>k==='elapsedMs'?undefined:v));
const sha=value=>createHash('sha256').update(value).digest('hex');
async function load(file,music){
  const page=await browser.newPage({acceptDownloads:true,viewport:{width:1400,height:960}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(pathToFileURL(resolve(file)).href);
  await page.locator('#file').setInputFiles(music);
  await page.locator('#run').click();
  await page.waitForFunction(()=>document.querySelector('#principalSummary').textContent.includes('назначено'),
    {timeout:90000});
  assert.deepEqual(errors,[]);
  return {page,errors};
}
try{
  const {page,errors}=await load(html,score);
  const expected=JSON.parse(readFileSync(replay));
  assert.equal(await page.locator('#keyboard .center div').first().textContent(),'2·3·4');
  assert.equal(await page.locator('[data-special-marker]').count(),72);
  await page.locator('#principalLookup').fill(String(expected.primary.specialExecution[0].attackIds[0]));
  await page.locator('#principalOpen').click();
  assert.match(await page.locator('.specialWarning').textContent(),/физически сложно/);
  assert(await page.locator('.specialOption').count()>0);
  assert.equal(await page.getByRole('button',{name:'Выбрать вариант'}).count(),0);
  const download=page.waitForEvent('download',{timeout:90000});
  await page.locator('#export').click();
  const report=JSON.parse(readFileSync(await (await download).path(),'utf8'));
  assert.deepEqual(stable(report.noteStructures.routes[0]),stable(expected.route));
  assert.deepEqual(stable(report.primary),stable(expected.primary));
  assert.deepEqual(stable(report.audit),stable(expected.audit));
  assert.deepEqual(report.specialSelections,{});
  assert.deepEqual(errors,[]);
  console.log('PASS Interstellar: offline import, all 72 score markers, warnings, drafts, and full JSON match fixed replay');
  await page.close();

  for(const music of corpus){
    const results=[];
    for(const file of [baseline,html]){
      const {page,errors}=await load(file,music);
      const data=await page.evaluate(()=>({
        route:msReport.routes[0],primary:primaryResult,summary:primaryAudit.summary,
        categories:primaryAudit.boundaryCategories??null,legacy:primaryAudit.legacyProblemBoundaries??
          primaryAudit.boundaryChecks.filter(b=>b.state!=='APPLICABLE').length
      }));
      assert.deepEqual(errors,[]);
      results.push(data);
      await page.close();
    }
    const [before,after]=results;
    assert.deepEqual(stable(before.route),stable(after.route));
    const attacks=p=>p.attacks.map(({id,key,onset,end,brickId,structureId})=>[id,key,onset,end,brickId,structureId]);
    assert.deepEqual(attacks(before.primary),attacks(after.primary));
    assert.equal(after.summary.byCategory.PHYSICAL.findings,0);
    assert(after.summary.assigned>=before.summary.assigned);
    const changed=after.primary.attacks.flatMap((n,i)=>{
      const old=before.primary.attacks[i];
      return n.finger!==old.finger||n.zone!==old.zone?[{id:n.id,key:n.key,from:[old.finger,old.zone],to:[n.finger,n.zone]}]:[];
    });
    const describe=r=>({summary:r.summary,categories:r.categories,legacy:r.legacy,assignmentMs:r.primary.elapsedMs});
    rows.push({source:basename(music),sha256:sha(readFileSync(music)),hand:after.primary.hand,bricks:after.route.bricks.length,
      before:describe(before),after:describe(after),changed});
    console.log('PASS '+basename(music)+': '+before.summary.assigned+' → '+after.summary.assigned+
      ' / '+after.summary.total+'; changes: '+changed.length);
  }
  writeFileSync(out,JSON.stringify(rows,null,2));
}finally{
  await browser.close();
}
