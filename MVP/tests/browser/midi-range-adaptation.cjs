const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
(async()=>{
 const base=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8832';
 const output=process.env.PLAY12_TEST_OUTPUT_DIR||'/tmp/play12-midi-range';
 fs.mkdirSync(output,{recursive:true});
 const b=await chromium.launch({
  executablePath:process.env.PLAY12_TEST_CHROMIUM,
  args:['--disable-gpu'],
  ...(process.env.PLAY12_TEST_PROXY?{proxy:{server:process.env.PLAY12_TEST_PROXY}}:{})
 });
 try{
 for(const lang of ['ru','en']) for(const [left,right,octave] of [[60,84,true],[64,88,false],[21,108],[36,96],[40,88],[48,84],[null,null]]){
  const p=await b.newPage({viewport:{width:1440,height:900},ignoreHTTPSErrors:!!process.env.PLAY12_TEST_PROXY});
  await p.addInitScript(()=>localStorage.setItem('play12.import.help-seen.v1','1'));
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  if(left!==null)await p.addInitScript(({left,right})=>{
   const input={id:'sim-midi',name:'Simulated keyboard',state:'connected',onmidimessage:null};
   window.testMidiInput=input;
   const listeners=new Set();
   const access={inputs:new Map([[input.id,input]]),addEventListener(_,fn){listeners.add(fn);},removeEventListener(_,fn){listeners.delete(fn);}};
   window.replaceMidi = () => {
    input.state='disconnected';
    const next={id:'second-midi',name:'Second keyboard',state:'connected',onmidimessage:null};
    access.inputs.set(next.id,next);
    for(const listener of listeners)listener();
    window.testMidiInput=next;
   };
   window.pressMidi = note => {
    window.testMidiInput.onmidimessage({data:[0x90,note,100]});
    window.testMidiInput.onmidimessage({data:[0x80,note,0]});
   };
   Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>access});
   const query=navigator.permissions.query.bind(navigator.permissions);
   navigator.permissions.query=d=>d.name==='midi'?Promise.resolve({state:'granted'}):query(d);
   if(!localStorage.getItem('play12.midi-calibration.v1'))localStorage.setItem('play12.midi-calibration.v1',JSON.stringify({inputId:input.id,channel:1,leftMidi:left,rightMidi:right,keyCount:right-left+1,functionMidi:right,verified:true}));
  },{left,right});
  await p.goto(base+(lang==='ru'?'/ru':'')+'/MVP/import/',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>document.getElementById('file')?.disabled===false);
  if(await p.locator('.import-help-dialog').isVisible())await p.locator('.import-help-dialog button').click();
  await p.locator('#file').setInputFiles('MVP/tests/fixtures/piano-workspace.musicxml');
  await p.locator('#engine-source').click();
  await p.locator('#save').click();
  await p.waitForFunction(attached=>window.play12MainController&&(!attached||window.play12MidiDiagnostic.currentStatus?.status==='connected'),left!==null);
  const box=p.locator('.main-range-dialog');
  if(octave===undefined){await p.waitForTimeout(600);assert(!await box.isVisible());assert.deepEqual(errors,[]);await p.close();continue;}
  await box.waitFor();
  await p.screenshot({path:join(output,lang+'-'+(octave?'three':'two')+'.png')});
  assert.equal(await box.locator('[data-mode]').count(),octave?3:2);
  assert.equal(await box.locator('button').count(),octave?3:2);
  assert.equal(await box.locator('p').count(),2);
  const state=()=>p.evaluate(()=>{const c=play12MainController,p=c.playback;return {mode:c.performanceChoice?.mode,pitches:p.events.map(e=>e.midi),events:p.events.map(e=>[e.id,e.start,e.duration,e.midi]),total:p.totalQuarters,rounds:p.rounds.length,expected:p.practiceEvents.flatMap(e=>e.events.map(n=>n.midi))};});
  const original=await state();
  await p.keyboard.press('Escape');
  await p.locator('#practice-board-mode').click();
  assert.equal(await p.locator('#practice-board-mode').getAttribute('aria-pressed'),'false');
  await p.locator('.main-midi-range-action').click();
  if(octave){
   await box.locator('[data-mode="octave"]').click();
   await p.waitForFunction(()=>play12MainController.performanceChoice?.mode==='octave');
   const shifted=await state();
   assert.deepEqual(shifted.pitches,original.pitches.map(n=>n+12));assert.equal(shifted.total,original.total);
   await p.reload();await p.waitForFunction(()=>window.play12MainController?.performanceChoice?.mode==='octave');
   assert(!await box.isVisible());
  }
  if(!await box.isVisible())await p.locator('.main-midi-range-action').click();
  await box.locator('[data-mode="auto"]').click();
  await p.locator('dialog[aria-labelledby="midi-auto-title"] button').click();
  await p.waitForFunction(()=>play12MainController.performanceChoice?.mode==='auto');
  assert.deepEqual((await state()).events,original.events);assert((await state()).expected.every(n=>n>=left&&n<=right));
  await p.locator('#practice-board-mode').click();
  await p.evaluate(()=>{window.robotLog=[];const a=play12Playback.audio;const note=a.noteOn.bind(a);a.noteOn=(...x)=>{if(String(x[0]).startsWith('robot:'))robotLog.push(x.slice(0,5));return note(...x);};});
  await p.locator('#play').click();
  await p.waitForFunction(()=>robotLog.some(x=>x[1]===48));
  assert.equal(await p.evaluate(()=>robotLog.filter(x=>x[0]===robotLog[0][0]).length),1);
  await p.waitForFunction(()=>{
    const c=play12Playback, e=c.waitingForInput||c.expectedPracticeEvent;
    if(e&&!c.countIn&&(!c.clock.running||c.audioContext.currentTime>=e.expectedAudioTime-.025)){
      for(const note of e.events)pressMidi(note.midi);
    }
    return c.svg.querySelector('[data-round-marker="1"].is-round-success');
  },null,{polling:15,timeout:15000});
  if(await p.locator('#pause').isEnabled())await p.locator('#pause').click();
  await p.locator('.main-midi-range-action').click();
  await box.locator('[data-mode="exclude"]').click();await p.waitForFunction(()=>play12MainController.performanceChoice?.mode==='exclude');
  const excluded=await state();
  assert.deepEqual(excluded.events,original.events.filter(e=>e[3]>=left&&e[3]<=right));assert.equal(excluded.total,original.total);assert.equal(excluded.rounds,original.rounds);
  await p.locator('.main-midi-range-action').click();
  await box.locator('[data-mode="original"]').click();await p.waitForFunction(()=>!play12MainController.performanceChoice);
  assert.deepEqual((await state()).events,original.events);
  if(lang==='ru'&&octave){
   await p.locator('.main-midi-range-action').click();
   await box.locator('[data-mode="auto"]').click();
  await p.locator('dialog[aria-labelledby="midi-auto-title"] button').click();
   await p.evaluate(()=>replaceMidi());
   await p.waitForFunction(()=>play12MidiDiagnostic.calibrationMode==='left');
   await p.evaluate(()=>{pressMidi(84);pressMidi(108);});
   await p.waitForFunction(()=>play12MidiDiagnostic.calibrationMode==='unusual');
   await p.locator('.main-midi button').click();
   await p.waitForFunction(()=>play12MidiDiagnostic.calibrationMode==='confirm');
   await p.locator('.main-midi button').click();
   await p.evaluate(()=>pressMidi(108));
   await p.waitForFunction(()=>play12MidiDiagnostic.getCalibration()?.inputId==='second-midi');
   await box.waitFor();
   assert.equal(await box.locator('[data-mode="exclude"]').count(),0);
   assert.deepEqual((await state()).events,original.events);
   await box.locator('[data-mode="octave"]').click();
   assert.deepEqual((await state()).pitches,original.pitches.map(n=>n+36));
   await p.locator('.main-midi-range-action').click();
   await box.locator('[data-mode="auto"]').click();
  await p.locator('dialog[aria-labelledby="midi-auto-title"] button').click();
   await p.locator('#practice-board-mode').click();
   await p.locator('#play').click();
   await p.waitForFunction(()=>play12Playback.clock.position>=4,null,{timeout:15000});
   assert.deepEqual((await state()).expected,[]);
   assert.equal(await p.locator('[data-round-marker].is-round-success').count(),0);
  }
  assert.deepEqual(errors,[]);
  console.log(lang,left,right,'PASS',original.events.length,excluded.events.length);
  await p.close();
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1;});
