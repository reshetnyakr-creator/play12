'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8840';
const xml = fs.readFileSync('MVP/tests/fixtures/piano-workspace.musicxml');

async function run() {
  const browser = await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  try {
    let source;
    for (const [prefix,flag,version] of [['','','1.2.2'],['','?fingering=experimental-v2','2.0.0-experimental'],
      ['/ru','?fingering=experimental-v2','2.0.0-experimental']]) {
      const page = await browser.newPage();
      const workerPaths = [], errors = [];
      await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
      page.on('worker',worker=>workerPaths.push(new URL(worker.url()).pathname));
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(base+prefix+'/MVP/import/'+flag);
      await page.locator('.import-help-dialog button').click();
      await page.locator('#file').setInputFiles({name:'fixture.musicxml',mimeType:'application/xml',buffer:xml});
      await page.locator('#engine-source').click();
      await page.locator('#save').click();
      await page.waitForFunction(()=>window.play12MainController?.document);
      const doc = await page.evaluate(()=>play12MainController.document);
      assert.equal(doc.run.version,version);
      assert(doc.run.assigned>0);
      assert(workerPaths.includes(flag?'/MVP/experimental/fingering-v2/worker.mjs':'/MVP/editor/worker.js'));
      if (source) assert.deepEqual(doc.score,source);
      source = doc.score;
      await page.locator('#play12-score g[data-event-id]').first().waitFor({state:'attached'});
      assert.deepEqual(errors,[]);
      console.log(prefix||'/en',version,'engine import and render passed');
      await page.close();
    }
  } finally { await browser.close(); }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
