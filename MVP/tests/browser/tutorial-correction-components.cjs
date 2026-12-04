'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8898';
const output = process.env.PLAY12_TEST_OUTPUT_DIR || '/tmp/tutorial-correction-components';
const sizes = [[1440,900], [1180,820], [820,1180], [375,667], [667,375]];
const ranges = [[21,108], [36,96], [48,96], [48,84], [48,72], [22,106]];

async function check(browser, locale) {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  try {
    await page.route('**/*', request => new URL(request.request().url()).origin === base ? request.continue() : request.abort());
    await page.goto(base + (locale === 'ru' ? '/ru' : '') + '/MVP/tutorial/');
    await page.waitForFunction(() => window.play12Playback);
    await page.locator('#onboarding-start').click();
    for (const [width,height] of sizes) {
      await page.setViewportSize({width,height});
      const [left,right,demo] = await page.evaluate(() =>
        ['onboarding-midi-ready','onboarding-midi-guide','onboarding-demo'].map(id => document.getElementById(id).getBoundingClientRect().toJSON())
      );
      assert(left.width > 0 && Math.abs(left.width - right.width) < .1);
      assert(Math.abs(left.left - demo.left) < .1 && Math.abs(right.right - demo.right) < .1);
    }
    await page.setViewportSize({width:1440,height:900});
    await page.screenshot({path:output+'/'+locale+'-connect.png'});

    // Exercise the rendering component over its range/zero matrix, independently
    // of the separate end-to-end course that selects zero via the visible UI.
    const mismatches = await page.evaluate(async ranges => {
      const piano = play12Playback.pianoView;
      const problems = [];
      const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      for (const [min,max] of ranges) for (let zero = 60; zero < 72; zero++) {
        piano.setRange(min,max);
        piano.setZeroMidi(zero);
        await nextFrame();
        const keys = [...piano.svg.querySelectorAll('.piano-key')].sort((a,b)=>a.dataset.midi-b.dataset.midi);
        const modules = [...piano.svg.querySelectorAll('.piano-card-module')];
        if (!piano.svg.classList.contains('piano-geometric') || keys.length !== max-min+1 ||
            Number(keys[0]?.dataset.midi) !== min || Number(keys.at(-1)?.dataset.midi) !== max ||
            !modules.length) problems.push({min,max,zero,keys:keys.length,cards:modules.length});
        for (const module of modules) {
          const key = piano.keys.get(Number(module.dataset.cardMidi));
          const glyph = module.querySelector('.piano-card-glyph');
          const matrix = glyph.transform.baseVal.consolidate().matrix;
          const bbox = glyph.getBBox();
          const left = matrix.a*bbox.x + matrix.e;
          const right = left + matrix.a*bbox.width;
          if (module.dataset.symbol !== key?.dataset.play12Symbol ||
              left < Number(module.dataset.faceLeft)-.01 || right > Number(module.dataset.faceRight)+.01)
            problems.push({min,max,zero,midi:module.dataset.cardMidi,left,right});
        }
      }
      piano.setRange(21,108);
      piano.setZeroMidi(24);
      await nextFrame();
      return problems;
    }, ranges);
    assert.deepEqual(mismatches, []);
    await page.locator('#onboarding-demo').click();
    await page.locator('#piano-view').screenshot({path:output+'/'+locale+'-piano.png'});
    const pianoRect = await page.locator('#piano-view').boundingBox();
    for (const [edge, offset] of [['first',0], ['last',pianoRect.width-160]]) {
      await page.screenshot({
        path:output+'/'+locale+'-piano-'+edge+'.png',
        clip:{x:pianoRect.x+offset,y:pianoRect.y,width:160,height:pianoRect.height}
      });
    }

    await page.keyboard.press('p');
    await page.waitForFunction(() => play12Playback.clock.position > 5);
    await page.locator('#pause').click();
    assert.equal(await page.evaluate(() => play12Onboarding.getState().successes['listen-complete']), undefined);
    await page.locator('#play').click();
    await page.waitForFunction(() => play12Onboarding.getState().successes['listen-complete'] &&
      !document.getElementById('round-ok12').hidden, null, {timeout:60000});
    assert.equal(await page.evaluate(() => play12Onboarding.getState().onboardingStep), 'LISTEN_AND_CONTROL');
    await page.screenshot({path:output+'/'+locale+'-ok12.png'});
    await page.waitForFunction(() => play12Onboarding.getState().onboardingStep === 'CHOOSE_ZERO');
    console.log(locale + ': connection 5/5, piano 72 range/zero cases, natural Listen → OK12 → Zero');
  } finally { await page.close(); }
}

(async()=>{
  fs.mkdirSync(output,{recursive:true});
  const browser = await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  try { await Promise.all(['ru','en'].map(locale=>check(browser,locale))); }
  finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
