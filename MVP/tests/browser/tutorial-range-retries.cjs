const assert=require('node:assert/strict');
const{chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
(async()=>{const browser=await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});try {
 await Promise.all(['ru','en'].map(async lang=>{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const base=process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8898';
 try{
 await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await page.addInitScript(()=>{
   if(localStorage.getItem('play12.onboarding.state.v1'))return;
   localStorage.setItem('play12.onboarding.state.v1',JSON.stringify({onboardingStep:'TRY_IT_YOURSELF',inputMode:'demo',chooseZeroCompleted:true,cardsSetupCompleted:true,practiceGuideStage:'round-practice',highestUnlockedStep:5,metronomeUnlocked:true,roundUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true}));
   localStorage.setItem('play12.tutorial.round-loop.v1',JSON.stringify({from:3,to:6,loop:true,precount:false,rangeKind:'manual'}));
   localStorage.setItem('play12.tutorial.tempo.v1',JSON.stringify({bpm:240,original:false}));
 });
 await page.goto(base+(lang==='ru'?'/ru':'')+'/MVP/tutorial/');
 await page.waitForFunction(()=>window.play12Playback);
 await page.locator('#onboarding-continue').click();
 await page.locator('#play').click();
 const cdp=await page.context().newCDPSession(page);
 const touch=async points=>{await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});};
 const bpm=await page.evaluate(()=>play12Playback.clock.bpm);
 const rejected=new Set(),deadline=Date.now()+90000;
 let seenHelp=false;
 while(Date.now()<deadline) {
  const snapshot=await page.evaluate(()=>{
    const c=play12Playback,s=play12Onboarding.getState(),hint=document.querySelector('#onboarding-listen-coach');
    const status={stage:s.practiceGuideStage,bpm:c.clock.bpm,lap:c.loopWrapCount||0,help:!hint.hidden&&/Try slowing down|Попробуй уменьшить темп/.test(hint.textContent)};
    const e=c.waitingForInput||c.expectedPracticeEvent;
    if(!e||c.countIn||c.practicePaused||c.clock.running&&c.audioContext.currentTime<e.expectedAudioTime-.025)return status;
    const points=key=>{const r=key.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height*.9};};
    const midis=[...new Set(e.events.map(n=>n.midi))];
    status.correct=midis.map((midi,id)=>({...points(c.pianoView.keys.get(midi)),id}));
    const wrong=[...c.pianoView.keys.keys()].find(midi=>!midis.includes(midi)&&c.pianoView.keys.get(midi).dataset.keyType==='white');
    status.wrong=[{...points(c.pianoView.keys.get(wrong)),id:0}];
    return status;
  });
  assert.equal(snapshot.bpm,bpm);
  if(snapshot.help){assert.equal(snapshot.lap,5);if(!seenHelp)await page.screenshot({path:'/tmp/tir-retry-help-'+lang+'.png'});seenHelp=true;}
  if(snapshot.stage==='final-instruction'){
    assert(seenHelp);assert.equal(rejected.size,5);
    console.log(lang,'five completed failed loops, tempo unchanged, sixth loop passed');
    return;
  }
  if(snapshot.correct){
    if(snapshot.lap<5&&!rejected.has(snapshot.lap)){await touch(snapshot.wrong);rejected.add(snapshot.lap);}
    await touch(snapshot.correct);
  }
  await page.waitForTimeout(20);
 }
 throw Error('Round retry scenario timed out');
 }finally{await page.close();}
 }));
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
