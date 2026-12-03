'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8840';
const baseline = process.env.PLAY12_TEST_BASELINE_URL;
const output = process.env.PLAY12_TEST_OUTPUT_DIR || '/tmp/play12-import-workflow';
const xml = fs.readFileSync('MVP/tests/fixtures/piano-workspace.musicxml', 'utf8');
const part = xml.match(/<part id="P1">.*<\/part>/s)[0];
const multipart = xml.replace('</part-list>', '<score-part id="P2"><part-name>Piano</part-name></score-part></part-list>')
  .replace('</score-partwise>', part.replace('id="P1"', 'id="P2"') + '</score-partwise>');
const payload = source => ({name:'fixture.musicxml', mimeType:'application/xml', buffer:Buffer.from(source)});

async function modal(page, selector, width, height) {
  const dialog = page.locator(selector);
  await dialog.waitFor();
  const bounds = await dialog.boundingBox();
  assert(Math.abs(bounds.x + bounds.width / 2 - width / 2) <= 1);
  assert(Math.abs(bounds.y + bounds.height / 2 - height / 2) <= 1);
  const appearance = await dialog.evaluate(el => ({
    background:getComputedStyle(el).backgroundColor,
    focused:document.activeElement.tagName,
    outline:getComputedStyle(document.activeElement).outlineStyle
  }));
  assert.deepEqual(appearance, {background:'rgb(245, 245, 245)', focused:'H2', outline:'none'});
  await page.keyboard.press('Tab');
  assert(await page.evaluate(() => document.activeElement.matches(':focus-visible')));
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');
  await page.keyboard.press('Shift+Tab');
  return dialog;
}

async function run() {
  fs.mkdirSync(output, {recursive:true});
  const browser = await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM, args:['--disable-gpu']});
  try {
    for (const [name, width, height, touch] of [
      ['desktop',1440,900,false], ['tablet',820,1180,true], ['phone',375,667,true]
    ]) for (const lang of ['ru','en']) {
      const page = await browser.newPage({viewport:{width,height}, isMobile:touch, hasTouch:touch});
      const route = (lang === 'ru' ? '/ru' : '') + '/MVP/import/';
      const errors = [];
      await page.route('**/*', r => [base,baseline].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort());
      page.on('pageerror', error => errors.push(error.message));
      if (baseline && name === 'desktop') {
        await page.goto(baseline + route);
        await page.locator('.import-help-dialog button').click();
        await page.screenshot({path:path.join(output,lang+'-before-upload.png')});
        await page.locator('#file').setInputFiles(payload(xml));
        await page.locator('#save').waitFor();
        await page.screenshot({path:path.join(output,lang+'-before-title.png')});
      }
      await page.goto(base + route);
      await modal(page,'.import-help-dialog',width,height);
      await page.locator('.import-help-dialog button').click();
      const key = name+'-'+lang;
      const shot = (suffix, selector) => {
        const file = {path:path.join(output,key+'-'+suffix+'.png')};
        return selector ? page.locator(selector).screenshot(file) : page.screenshot(file);
      };
      const upload = page.locator('#import-file-button');
      await upload.waitFor();
      await page.keyboard.press('Tab');
      await page.mouse.move(0,0);
      await shot('upload');
      await page.locator('#file').setInputFiles(payload(multipart));
      const parts = await modal(page,'#part-dialog',width,height);
      assert.equal(await parts.locator('input[type=checkbox]').count(),0);
      const choices = parts.getByRole('radio');
      await choices.nth(0).check();
      await choices.nth(1).check();
      assert.equal(await parts.locator('input:checked').count(),1);
      assert.equal(await choices.nth(0).isChecked(),false);
      await page.mouse.move(0,0);
      await shot('parts','#part-dialog');
      await page.locator('#confirm-parts').click();
      await modal(page,'#choice',width,height);
      if (name === 'desktop')await shot('fingering','#choice');
      await page.locator('#file-source').click();
      const title = page.locator('#composition-title');
      assert.equal(await title.inputValue(),'Workspace fixture');
      assert.equal(await upload.isVisible(),false);
      const heights = await page.locator('#back,#save').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height));
      assert.equal(heights[0],heights[1]);
      await shot('title');
      await title.fill('Discarded draft');
      await page.locator('#back').click();
      await upload.waitFor();
      assert.equal(await page.locator('#file').inputValue(),'');
      assert.equal(await page.evaluate(async()=> (await Play12Editor.Store.list()).length),0);
      await page.locator('#file').setInputFiles(payload(xml));
      await page.locator('#file-source').click();
      assert.equal(await title.inputValue(),'Workspace fixture');
      assert.equal(await parts.isVisible(),false);
      const edited = lang === 'ru' ? 'Проверка импорта' : 'Import check';
      await title.fill(edited);
      await page.locator('#save').click();
      await page.waitForFunction(()=>window.play12MainController?.document);
      assert.equal(await page.evaluate(()=>play12MainController.document.title),edited);
      assert.equal(await page.evaluate(()=>play12MainController.document.mode),'source');
      await page.locator('#play12-score g[data-event-id]').first().waitFor({state:'attached'});
      assert.deepEqual(errors,[]);
      await page.close();
      console.log(key,'upload, single-part choice, keyboard focus, Back and titled save passed');
    }
  } finally {
    await browser.close();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
