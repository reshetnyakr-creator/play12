'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8898';
const output=process.env.PLAY12_TEST_OUTPUT_DIR||'/tmp/play12-card-midi';

async function verify(browser,locale) {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try {
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.addInitScript(()=>{
      window.testMidiInput={id:'play12-test',name:'Test MIDI',state:'connected',onmidimessage:null};
      Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({
        inputs:new Map([[testMidiInput.id,testMidiInput]]),
        addEventListener(){},removeEventListener(){}
      })});
    });
    const send=(note,on)=>page.evaluate(([note,on])=>{
      testMidiInput.onmidimessage({data:[on?0x90:0x80,note,on?100:0]});
    },[note,on]);
    const tapNote=async note=>{await send(note,true);await send(note,false);};
    const click=id=>page.locator('#'+id).click();
    await page.goto(origin+(locale==='ru'?'/ru':'')+'/MVP/tutorial/');
    await page.waitForFunction(()=>window.play12Playback);
    await click('onboarding-start');await click('onboarding-midi-ready');
    await page.waitForFunction(()=>!!testMidiInput.onmidimessage);
    await tapNote(60);await click('onboarding-midi-continue');
    await tapNote(36);await tapNote(96);await click('onboarding-midi-calibrate-confirm');
    await tapNote(96);await click('onboarding-midi-calibration-continue');
    for(let i=0;i<3;i++)await click('onboarding-skip');
    await page.waitForFunction(()=>play12Onboarding.getState().zeroSetupStage==='button');
    await click('onboarding-choose-zero');
    await tapNote(60);
    await click('use-zero');
    const link=page.locator('#onboarding-listen-prompt a.mvp-button-secondary');
    await link.waitFor();
    assert.equal(await link.getAttribute('href'),locale==='ru'?'/ru/cards.html':'/cards.html');
    assert.equal(await link.evaluate(n=>getComputedStyle(n).textDecorationLine),'none');
    assert.notEqual(await link.evaluate(n=>document.activeElement===n),true);
    await page.screenshot({path:output+'/'+locale+'-card-link.png'});
    await click('cards-ready');
    await page.waitForFunction(()=>play12Onboarding.getState().zeroSetupStage==='verify-yellow');
    const yellow=await page.evaluate(()=>play12Playback.pianoView.midiForCard('1',2));
    await tapNote(yellow+1);
    assert.equal(await page.evaluate(()=>play12Onboarding.getState().zeroSetupStage),'verify-yellow');
    await page.evaluate(()=>{
      const engine=play12Playback.audio, original=engine.noteOn.bind(engine);
      window.cardMidiVoices=0;
      engine.noteOn=(...args)=>{window.cardMidiVoices++;return original(...args);};
    });
    await send(yellow,true);
    await page.waitForFunction(note=>{
      const c=play12Playback,key=c.pianoView.keys.get(note);
      return key?.classList.contains('is-input-active') &&
        c.stage.dataset.lastInputNoteOn===`midi:${note}:100`;
    },yellow);
    assert.equal(await page.evaluate(()=>window.cardMidiVoices),1);
    assert.equal(await page.evaluate(()=>play12Onboarding.getState().zeroSetupStage),'verify-green');
    await page.screenshot({path:output+'/'+locale+'-midi-held.png'});
    await send(yellow,false);
    await page.waitForFunction(note=>{
      const c=play12Playback;
      return !c.pianoView.keys.get(note)?.classList.contains('is-input-active') &&
        c.stage.dataset.lastInputNoteOff===`midi:${note}` &&
        ![...c.inputNotes.values()].some(e=>e.midi===note);
    },yellow);
    const green=await page.evaluate(()=>play12Playback.pianoView.midiForCard('2',3));
    await tapNote(green);
    await page.waitForFunction(()=>play12Onboarding.getState().practiceGuideStage==='practice-info');
    console.log(locale+' card link, wrong-note rejection, MIDI Note On/Off, single audio voice');
  } finally {await page.close();}
}
(async()=>{
  fs.mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  try {await Promise.all(['ru','en'].map(locale=>verify(browser,locale)));}
  finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
