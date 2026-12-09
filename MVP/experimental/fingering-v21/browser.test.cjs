'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8840';

const traceableRecovery=trace=>['L','R'].every(hand=>Array.isArray(trace.hands[hand].recovery.events));

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  try {
    const page=await browser.newPage({acceptDownloads:true});
    await page.goto(origin+'/MVP/import/?fingering=experimental-v21');
    const help=page.locator('.import-help-dialog button');
    await help.waitFor({state:'attached'});
    if(await help.isVisible())await help.click();
    await page.locator('#file').setInputFiles('MVP/tests/fixtures/piano-workspace.musicxml');
    await page.locator('#engine-source').click();
    await page.locator('#save').click();
    await page.waitForFunction(()=>window.play12MainController?.document?.run?.version==='2.1.2-experimental');
    await page.locator('#play12-score g[data-event-id]').first().waitFor({state:'attached'});
    const doc=await page.evaluate(()=>play12MainController.document);
    assert.equal(doc.run.profile.id,'experimental-v21');
    assert(doc.run.decisionTrace.summary.assignedAttacks>0);
    assert(traceableRecovery(doc.run.decisionTrace));
    const url=new URL(page.url());
    url.searchParams.set('dev','1');
    await page.goto(url.href);
    const traceButton=page.getByRole('button',{name:'Decision Trace JSON'});
    await page.getByText('Diagnostics',{exact:true}).click();
    const [download]=await Promise.all([page.waitForEvent('download'),traceButton.click()]);
    const trace=JSON.parse(await fs.readFile(await download.path(),'utf8'));
    assert.equal(trace.version,'2.1.2-experimental');
    assert.deepEqual(trace.attacks,doc.run.decisionTrace.attacks);
    console.log('v2.1.2 import, render, persisted result and Decision Trace download passed');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
