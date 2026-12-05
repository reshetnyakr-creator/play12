'use strict';

// Preserve the historical test entry point for the current one-pass protocol.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const base=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8769';
const out=process.env.PLAY12_TEST_OUTPUT_DIR||'/tmp/play12-round-protocol';

async function verify(browser,locale) {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    await page.addInitScript(()=>{
      if (localStorage.getItem('play12.onboarding.state.v1')) return;
      localStorage.setItem('play12.onboarding.state.v1',JSON.stringify({
        onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-practice',highestUnlockedStep:5,
        inputMode:'demo',practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,
        metronomeUnlocked:true,roundUnlocked:true,chooseZeroCompleted:true,cardsSetupCompleted:true
      }));
      localStorage.setItem('play12.tutorial.round-loop.v1',JSON.stringify({from:3,to:6,loop:true,precount:false,rangeKind:'manual'}));
    });
    await page.goto(base+(locale==='ru'?'/ru':'')+'/MVP/tutorial/');
    await page.waitForFunction(()=>window.play12Playback);
    await page.locator('#onboarding-continue').click();
    await page.locator('#play').click();
    await page.waitForFunction(()=>{
      const c=play12Playback, expected=c.waitingForInput||c.expectedPracticeEvent;
      if(expected&&!c.countIn&&(!c.clock.running||c.audioContext.currentTime>=expected.expectedAudioTime-.025)){
        for(const note of expected.events){
          c.handleNoteOn(note.midi,100,'midi',note.id);
          c.handleNoteOff(note.midi,'midi',note.id);
        }
      }
      return play12Onboarding.getState().roundPasses===1;
    },null,{polling:15,timeout:45000});
    const result=await page.evaluate(()=>({
      passes:play12Onboarding.getState().roundPasses,
      grades:[...document.querySelectorAll('[data-round-marker].is-round-success')].map(n=>Number(n.dataset.roundMarker)),
      ok:!document.getElementById('round-ok12').hidden,
      rail:document.querySelectorAll('#round-training-progress').length
    }));
    assert.deepEqual(result,{passes:1,grades:[3,4,5,6],ok:true,rail:0});
    await page.screenshot({path:out+'/'+locale+'-range-ok.png'});
    await page.waitForFunction(()=>play12Onboarding.getState().practiceGuideStage==='final-instruction');
    await page.locator('#playback-grid').click();
    assert(await page.locator('[data-round-marker]').evaluateAll(markers=>markers.every(marker=>
      marker.getAttribute('transform')===`translate(${marker.dataset.roundRightX} ${marker.dataset.roundTopY})`)));
    return {locale,...result};
  }finally{await page.close();}
}
(async()=>{
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  try{const results=await Promise.all(['ru','en'].map(lang=>verify(browser,lang)));
    fs.writeFileSync(out+'/protocol.json',JSON.stringify(results,null,2));console.log(results);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
