'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8840';
const xml = fs.readFileSync('MVP/tests/fixtures/piano-workspace.musicxml');
const flag = '?fingering=experimental-v2';
const v2 = '2.0.1-experimental';

async function importScore(page,prefix,query) {
  await page.goto(base+prefix+'/MVP/import/'+query);
  const help = page.locator('.import-help-dialog button');
  await help.waitFor({state:'attached'});
  if (await help.isVisible()) await help.click();
  await page.locator('#file').setInputFiles({name:'fixture.musicxml',mimeType:'application/xml',buffer:xml});
  await page.locator('#engine-source').click();
  await page.locator('#save').click();
  await page.waitForFunction(()=>window.play12MainController?.document);
  await page.locator('#play12-score g[data-event-id]').first().waitFor({state:'attached'});
  return page.evaluate(()=>play12MainController.document);
}

async function assertRenderedFingers(page,expected) {
  await page.waitForFunction(assignments=>{
    const nodes=[...document.querySelectorAll('#play12-score g[data-event-id][data-finger]')];
    return nodes.length>0 && nodes.every(node=>
      (node.dataset.finger ? +node.dataset.finger : null)===(assignments[node.dataset.eventId]??null));
  },expected);
}

async function verifyTranspose(page,workerPaths,doc,delta) {
  const workerCount = workerPaths.length;
  const transposed = await page.evaluate(async delta=>{
    const controller=play12MainController;
    const {calculateExperimental}=await import('/MVP/experimental/fingering-v2/adapter.mjs');
    const score=Play12Editor.clone(controller.document.score);
    for (const note of Play12Editor.events(score)) note.pitch.midi+=delta;
    const expected=calculateExperimental(Play12Editor,score,controller.document.manual).assignments;
    controller.playback.setRuntimeZeroNote(controller.playback.referenceZeroNote+delta);
    dispatchEvent(new Event('play12:zero-confirmed'));
    return expected;
  },delta);
  await page.getByRole('button',{name:'Recalculate fingering',exact:true}).click();
  await assertRenderedFingers(page,transposed);
  assert.deepEqual(workerPaths.slice(workerCount),['/MVP/experimental/fingering-v2/worker.mjs']);
  assert.deepEqual(await page.evaluate(()=>play12MainController.document.run.assignments),doc.run.assignments);
  await page.evaluate(()=>{
    play12MainController.playback.setRuntimeZeroNote(play12MainController.playback.referenceZeroNote);
    dispatchEvent(new Event('play12:zero-confirmed'));
  });
  await assertRenderedFingers(page,doc.run.assignments);
}

async function checkClocksDiagnostics(page,workerPaths,path) {
  const imported=JSON.parse(fs.readFileSync(path,'utf8')).document;
  const doc=await page.evaluate(async original=>{
    const {calculateExperimental}=await import('/MVP/experimental/fingering-v2/adapter.mjs');
    const run=calculateExperimental(Play12Editor,original.score,original.manual);
    const updated={...original,id:crypto.randomUUID(),run,runs:[run],userId:Play12MainData.profile().userId};
    await Play12Editor.Store.put(updated);
    return updated;
  },imported);
  assert.equal(doc.run.assigned,195);
  assert.deepEqual(['P1.m4.e5','P1.m4.e6','P1.m4.e7'].map(id=>doc.run.assignments[id]),[5,3,1]);
  assert.equal(doc.run.diagnostics.L.libraryDecisions.filter(d=>d.status==='APPLIED'&&d.structureId.startsWith('chord:')).length,11);
  await page.goto(base+'/MVP/main/?composition='+doc.id);
  await page.waitForFunction(id=>window.play12MainController?.document?.id===id,doc.id);
  await assertRenderedFingers(page,doc.run.assignments);
  await verifyTranspose(page,workerPaths,doc,-4);
  console.log('Clocks diagnostics: approved chord, rendering, v2 transposition and reset passed');
}

async function run() {
  const browser = await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  try {
    let source;
    for (const prefix of ['','/ru']) {
      const page = await browser.newPage();
      const workerPaths = [], errors = [];
      await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
      page.on('worker',worker=>workerPaths.push(new URL(worker.url()).pathname));
      page.on('pageerror',error=>errors.push(error.message));
      if (!prefix) {
        const legacy = await importScore(page,prefix,'');
        assert.equal(legacy.run.version,'1.2.2');
        assert(workerPaths.includes('/MVP/editor/worker.js'));
        source=legacy.score;
      }
      const doc = await importScore(page,prefix,flag);
      assert.equal(doc.run.version,v2);
      assert(doc.run.assigned>0);
      if (source) assert.deepEqual(doc.score,source);
      await assertRenderedFingers(page,doc.run.assignments);
      assert(workerPaths.includes('/MVP/experimental/fingering-v2/worker.mjs'));
      if (!prefix) {
        const oldId = await page.evaluate(async()=>{
          const d=Play12Editor.clone(play12MainController.document);
          d.id='000-old-experiment';
          d.run.version='2.0.0-experimental';
          await Play12Editor.Store.put(d);
          return d.id;
        });
        const repeated = await importScore(page,prefix,flag);
        assert.equal(repeated.id,doc.id);
        assert.notEqual(repeated.id,oldId);

        await verifyTranspose(page,workerPaths,doc,4);
        const legacyAgain = await importScore(page,prefix,'');
        assert.equal(legacyAgain.run.version,'1.2.2');
        assert.notEqual(legacyAgain.id,doc.id);
        if (process.env.PLAY12_TEST_CLOCKS_DIAGNOSTICS)
          await checkClocksDiagnostics(page,workerPaths,process.env.PLAY12_TEST_CLOCKS_DIAGNOSTICS);
      }
      assert.deepEqual(errors,[]);
      console.log(prefix||'/en',v2,'import, storage and rendered fingers passed');
      await page.close();
    }
  } finally { await browser.close(); }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
