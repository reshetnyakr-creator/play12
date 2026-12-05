'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8890';
const output = process.env.PLAY12_TEST_OUTPUT_DIR || '/tmp/empty-shots';
const score = 'MVP/tests/fixtures/piano-workspace.musicxml';
const oneMeasure = fs.readFileSync(score,'utf8').replace(/(<\/measure>)[\s\S]*<\/part>/,'$1</part>');
const shortScore = {name:'short.musicxml',mimeType:'application/xml',buffer:Buffer.from(oneMeasure)};
const panes = ['.main-profile','.main-library-card','.training-skill-card','#playback-stage','#playline','#practice-loop-board','.mvp-piano-host'];

async function geometry(page) {
  return page.evaluate(selectors => selectors.map(selector => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return [rect.x + scrollX,rect.y + scrollY,rect.width,rect.height].map(n=>Math.round(n*10)/10);
  }), panes);
}

async function run() {
  fs.mkdirSync(output,{recursive:true});
  const browser = await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  try {
    for (const [device,width,height,touch] of [['desktop',1440,900,false],['tablet',820,1180,true],['phone',375,667,true]]) {
      let comparison;
      for (const lang of ['ru','en']) {
        const page = await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch});
        const errors = [];
        page.on('pageerror',error=>errors.push(error.message));
        page.on('dialog',dialog=>dialog.accept());
        await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
        await page.addInitScript(()=>{
          const input={id:'fixture',name:'Test MIDI',state:'connected'};
          Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({inputs:new Map([[input.id,input]]),addEventListener(){},removeEventListener(){}})});
          const query=navigator.permissions.query.bind(navigator.permissions);
          navigator.permissions.query=details=>details.name==='midi'?Promise.resolve({state:'prompt'}):query(details);
        });
        const prefix = lang==='ru'?'/ru':'';
        const ready = async empty=>{
          await page.waitForFunction(value=>!!window.play12MainController && !!document.querySelector('.training-skill-card') &&
            (play12MainController.document===null)===value,empty);
          await page.waitForFunction(value=>!!document.querySelector('.main-melody')!==value,empty);
          await page.waitForTimeout(400);
        };
        const emptyControls = '#playline button,#practice-loop-board button,#round-navigator button,#tempo-navigator button';
        const testEmpty = async()=>{
          assert.equal(await page.locator('#play12-score g[data-event-id],.round-mini-block,.play12-round-marker').count(),0);
          assert(await page.locator('#play12-score .play12-cell').count()>100);
          assert(await page.locator(emptyControls).evaluateAll(buttons=>buttons.length>=20&&buttons.every(button=>button.disabled)));
          assert(await page.locator('.main-add-melody').isEnabled());
          assert(await page.locator('.main-midi-panel > button:visible,.main-midi button:visible').first().isEnabled());
        };
        const shot = async state=>{
          const capture = name=>page.screenshot({path:output+'/'+device+'-'+lang+'-'+name+'.png',fullPage:true});
          await capture(state);
          if(touch){
            await page.locator('[data-zone-target="2"]:visible').click();
            await page.waitForTimeout(420);
            await capture(state+'-practice');
            await page.locator('[data-zone-target="1"]:visible').click();
            await page.waitForTimeout(420);
          }
        };
        await page.goto(base+prefix+'/MVP/main/');
        await ready(true);
        await testEmpty();
        const key=page.locator('#piano-view .piano-key[data-midi]').first();
        assert(await key.count());
        const midi=Number(await key.getAttribute('data-midi'));
        await page.evaluate(()=>{window.noteLog=[];play12Playback.addNoteListener(event=>noteLog.push(event));});
        await key.dispatchEvent('pointerdown',{pointerId:1,pointerType:'mouse',button:0,bubbles:true});
        await key.dispatchEvent('pointerup',{pointerId:1,pointerType:'mouse',button:0,bubbles:true});
        assert(await page.evaluate(value=>noteLog.some(e=>e.midiNote===value&&e.type==='note-on'),midi));
        const layout=await geometry(page);
        if(comparison)assert.deepEqual(layout,comparison,device+' RU/EN empty geometry');
        comparison=layout;
        await shot('empty');
        if(await page.locator('[data-zone-target="0"]:visible').isVisible())await page.locator('[data-zone-target="0"]:visible').click();
        await page.locator('.main-add-melody').click();
        if(await page.locator('.import-help-dialog').isVisible())await page.locator('.import-help-dialog button').click();
        await page.waitForFunction(()=>document.querySelector('#file')?.disabled===false);
        if(await page.locator('.import-help-dialog').isVisible())await page.locator('.import-help-dialog button').click();
        await page.locator('#file').setInputFiles(lang==='ru'?score:shortScore);
        await page.locator('#file-source').click();
        await page.locator('#save').click();
        await ready(false);
        assert(await page.locator('#play12-score g[data-event-id]').count()>0);
        assert(await page.locator('.round-mini-block').count()>0);
        if(lang==='en')assert.equal(await page.locator('.play12-segment-ribbon').count(),0);
        assert(await page.locator('#play').isEnabled());
        assert(await page.locator('#practice-board-mode').isEnabled());
        const loaded=await geometry(page);
        console.log(device,lang,JSON.stringify({empty:layout,loaded}));
        assert.deepEqual(loaded,layout,device+' empty/loaded geometry');
        await shot('loaded');
        if(await page.locator('[data-zone-target="0"]:visible').isVisible())await page.locator('[data-zone-target="0"]:visible').click();
        await page.locator('.main-melody button').last().click();
        await ready(true);
        await testEmpty();
        assert.deepEqual(await geometry(page),layout,device+' after deletion');
        if(await page.locator('.main-midi-panel > button').isVisible())await page.locator('.main-midi-panel > button').click();
        await page.locator('.main-midi button:visible').click();
        await page.waitForFunction(()=>window.play12MidiDiagnostic.currentStatus?.status==='connected');
        assert.deepEqual(errors,[]);
        await page.close();
      }
    }
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
