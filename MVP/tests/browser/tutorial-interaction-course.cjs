// Real sequential course, without seeded progress or fabricated success events.
const{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const base=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8768',out=process.env.PLAY12_TEST_OUTPUT_DIR||'/tmp/play12-interaction-acceptance/course';if(!['localhost','127.0.0.1','play12.pro'].includes(new URL(base).hostname))throw Error('Use a local server or Play12 production');fs.mkdirSync(out,{recursive:true});
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']}),p=await b.newPage({hasTouch:process.env.PLAY12_TEST_TOUCH==='1',isMobile:process.env.PLAY12_TEST_TOUCH==='1',viewport:{width:Number(process.env.PLAY12_TEST_WIDTH)||1440,height:Number(process.env.PLAY12_TEST_HEIGHT)||900},screen:{width:Number(process.env.PLAY12_TEST_WIDTH)||1440,height:Number(process.env.PLAY12_TEST_HEIGHT)||900}}),errors=[],checks=[];p.on('pageerror',e=>{errors.push(e.stack);console.error(e.stack);});await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());await p.addInitScript(()=>{window.courseLoadErrors=[];window.addEventListener('play12:load-error',e=>courseLoadErrors.push(e.detail));});const cdp=await p.context().newCDPSession(p);const state=()=>p.evaluate(()=>play12Onboarding.getState()),guide=g=>p.waitForFunction(g=>play12Onboarding.getState().practiceGuideStage===g,g,{timeout:60000}),shot=async n=>{await p.waitForTimeout(220);await p.screenshot({path:`${out}/${n}.png`});};
const key=async midi=>{const l=p.locator(`.piano-key[data-midi="${midi}"]`),r=await l.boundingBox();await l.click({position:{x:r.width/2,y:r.height*.9}});};
const geometry=async()=>{const a=await p.evaluate(()=>({piano:document.getElementById('piano-view').getBoundingClientRect().toJSON(),w:innerWidth,h:innerHeight,scroll:document.documentElement.scrollWidth}));assert(a.piano.x>=-1&&a.piano.right<=a.w+1&&a.piano.bottom<=a.h+1&&a.scroll<=a.w,JSON.stringify(a));return a;};
const explore = process.env.PLAY12_TEST_EXPLORE === '1';
const wrongRange = process.env.PLAY12_TEST_WRONG_RANGE === '1';
const interrupt = process.env.PLAY12_TEST_INTERRUPT === '1';
const targetOnly = process.env.PLAY12_TEST_TARGET_ONLY === '1';
const skipMusic = process.env.PLAY12_TEST_SKIP_MUSIC === '1';
const isEnglish = process.env.PLAY12_TEST_LOCALE === 'en';
const skipButton = p.locator('#onboarding-skip');
const marks = p.locator('[data-round-marker].is-round-success');
const noMarks = async () => assert.equal(await marks.count(), 0);
const skipTask = async (name, next) => {
  assert.equal(await skipButton.innerText(), isEnglish ? 'Skip' : 'Пропустить');
  await shot('skip-' + name);
  await skipButton.click();
  await guide(next);
  await noMarks();
};
const visualMatrix = async name => {
  for (const [width, height] of [[1440,900],[1180,820],[820,1180],[667,375],[375,667]]) {
    await p.setViewportSize({width,height});
    await p.waitForTimeout(350);
    await geometry();
    assert(await p.locator('#play12-score svg').isVisible());
    if (name === 'practice-task') assert(await skipButton.isVisible());
    if (name === 'metronome') await noMarks();
    await shot(name + '-' + width + 'x' + height);
  }
  await p.setViewportSize({width:1440,height:900});
};
const perform=async next=>{
  await p.locator('#play').click();
  const deadline=Date.now()+120000;
  let capturedSuccess = false;
  while(Date.now()<deadline){
    if (next === 'metronome-info' && !capturedSuccess && await marks.count()) {
      await shot('03-valid-round');
      capturedSuccess = true;
    }
    const info=await p.evaluate(()=>{
      const c=play12Playback,stage=play12Onboarding.getState().practiceGuideStage;
      const e=c.waitingForInput||c.expectedPracticeEvent;
      if(!e||c.countIn||c.practicePaused||c.clock.running&&c.audioContext.currentTime<e.expectedAudioTime-.025)return {stage};
      const points=[...new Set(e.events.map(n=>n.midi))].map((midi,id)=>{
        const key=document.querySelector(`.piano-key[data-midi="${midi}"]`);
        const r=key.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height*.9,id};
      });
      return {stage,points};
    });
    if(info.stage===next){
      if (next === 'metronome-info') assert(capturedSuccess || await marks.count() > 0);
      checks.push(`real on-screen piano -> ${next}`);return;}
    if(info.points?.length){
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:info.points});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }
    await p.waitForTimeout(20);
  }
  fs.writeFileSync(out+'/timeout-state.json',JSON.stringify(await p.evaluate(()=>({state:play12Onboarding.getState(),position:play12Playback.clock.position,stage:play12Playback.stage.dataset.state,text:document.body.innerText})),null,2));
  throw Error('Course did not advance to '+next);
};
await p.goto(base+(process.env.PLAY12_TEST_LOCALE==='en'?'/MVP/tutorial/':'/ru/MVP/tutorial/'));await p.waitForFunction(()=>window.play12Playback);assert.deepEqual(await p.evaluate(()=>courseLoadErrors),[]);await p.locator('#onboarding-start').click();await p.locator('#onboarding-demo').click();await p.waitForTimeout(250);assert.equal(await p.evaluate(()=>play12Playback.clock.position),0);assert(await p.locator('#play12-score svg').isVisible());await geometry();await noMarks();await shot('01-listen');
if(process.env.PLAY12_TEST_RESIZE==='1'){
  await p.setViewportSize({width:690,height:820});
  await p.waitForFunction(()=>document.querySelector('.training-three-zones')?.classList.contains('is-three-narrow'));
  assert(await p.locator('#play12-score svg').isVisible());
  await shot('01-narrow-desktop');
  await p.setViewportSize({width:1440,height:900});
  await p.waitForFunction(()=>document.querySelector('.training-three-zones')?.classList.contains('is-three-wide'));
  assert.equal(await p.evaluate(()=>play12Playback.clock.position),0);
  checks.push('live resize Desktop -> narrow desktop -> Desktop preserved the lesson and start');
}
const zone = async index=>{
  const button=p.locator(`[data-zone-target="${index}"]:visible`);
  if(await button.isVisible())await button.click();
};
const selectRange = async (from,to)=>{
  for (const [control,target] of [['to',to],['from',from]]) {
    for(let attempts=0;attempts<12;attempts++){
      const value=Number(await p.locator('#round-'+control).innerText());
      if(value===target)break;
      await p.locator('#round-'+control+(value>target?'-minus':'-plus')).click();
    }
  }
};
const earlySettings = () => p.evaluate(()=>({
  tempo:play12Playback.clock.bpm, metronome:play12Playback.metronomeInput.checked,
  practice:play12Playback.getPracticeSettings(), loop:play12Playback.roundBoard.controlState(),
  zero:play12Playback.runtimeZeroNote, grid:document.getElementById('playback-grid').textContent
}));
let explored;
if(explore){
  await p.waitForFunction(()=>!document.getElementById('practice-loop-board').hidden &&
    !document.getElementById('tempo-navigator').hidden && !document.getElementById('onboarding-choose-zero').hidden);
  await p.locator('#tempo-navigator button').first().click();
  await p.locator('#tempo-metronome').click();
  await shot('01-early-metronome');
  await zone(2);
  await p.locator('#practice-board-mode').click();
  await p.locator('#practice-left-hand').click();
  await p.locator('#round-loop-toggle').click();
  await selectRange(wrongRange?2:3,wrongRange?5:6);
  await shot('01-early-practice');
  await zone(1);
  await p.locator('#playback-grid').click();
  await p.locator('#round-navigator button').first().click();
  await p.locator('#onboarding-choose-zero').click();
  await key(62);
  await p.locator('#use-zero').click();
  explored=await earlySettings();
  assert.equal((await state()).onboardingStep,'LISTEN_AND_CONTROL');
  assert(!(await state()).successes['zero-confirmed']);
  assert(explored.practice.practiceModeEnabled && !explored.practice.practiceLeftHandEnabled && explored.metronome);
  assert.deepEqual([explored.loop.from,explored.loop.to,explored.loop.loop],wrongRange?[2,5,true]:[3,6,true]);
}
await p.keyboard.press('p');await p.waitForFunction(()=>play12Onboarding.getState().successes?.['listen-play']);assert(await p.locator('#round-ok12').isVisible());checks.push('native P -> actual musical start -> OK12');await p.waitForFunction(()=>play12Playback.clock.position>5);await p.locator('#pause').click();await p.waitForFunction(()=>play12Onboarding.getState().pauseLearned);await p.locator('#play').click();await p.waitForFunction(()=>play12Onboarding.getState().onboardingStep==='CHOOSE_ZERO',null,{timeout:45000});await noMarks();
assert.equal((await state()).zeroSetupStage,'intro');assert(!await p.locator('#zero-chooser').isVisible());await p.waitForFunction(()=>{
  const coach=document.getElementById('onboarding-listen-coach');
  const hole=document.querySelector('.mvp-coach-spotlight mask g rect');
  const includesCenter=(id)=>{
    const r=document.getElementById(id).getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2;
    return hole && x>=hole.x.baseVal.value && x<=hole.x.baseVal.value+hole.width.baseVal.value &&
      y>=hole.y.baseVal.value && y<=hole.y.baseVal.value+hole.height.baseVal.value;
  };
  return coach.dataset.target==='choose-zero' && coach.classList.contains('has-dismiss-timer') &&
    includesCenter('onboarding-choose-zero') && !includesCenter('onboarding-skip');
},null,{timeout:5000});
await skipButton.click({trial:true});await shot('02-zero-intro');await p.waitForFunction(()=>play12Onboarding.getState().zeroSetupStage==='button');await shot('02-zero-button');await p.locator('#onboarding-choose-zero').click();await shot('02-zero-keyboard');if(explore)await p.waitForFunction(()=>play12Onboarding.getState().zeroSetupStage==='confirm');else await key(60);await shot('02-zero-confirm');assert(await p.evaluate(()=>{const r=document.getElementById('use-zero').getBoundingClientRect();return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).closest('#use-zero');}));await p.locator('#use-zero').click();assert((await state()).successes['zero-confirmed']);await p.waitForTimeout(1000);await p.locator('#cards-ready').click();await key(await p.evaluate(()=>play12Playback.pianoView.midiForCard('1',2)));await key(await p.evaluate(()=>play12Playback.pianoView.midiForCard('2',3)));await guide('practice-info');await geometry();
const practice=async()=>p.evaluate(()=>play12Playback.getPracticeSettings());
if(explore){
  const retained=await earlySettings();
  assert.equal(retained.tempo,explored.tempo);
  assert.equal(retained.zero,explored.zero);
  assert.equal(retained.grid,explored.grid);
  assert.deepEqual(retained.practice,explored.practice);
  assert.deepEqual([retained.loop.from,retained.loop.to,retained.loop.loop],wrongRange?[2,5,true]:[3,6,true]);
  await shot('03-preconfigured-spotlight');
  await guide('ready');
  assert(!(await state()).successes['practice-song']);
} else {
assert.equal((await practice()).practiceModeEnabled,false);
assert.equal((await practice()).practiceLeftHandEnabled,true);
assert.equal((await practice()).practiceRightHandEnabled,true);
const initial=await p.evaluate(()=>({bpm:play12Playback.clock.bpm,original:play12Playback.clock.tempoOffset(),metro:play12Playback.metronomeInput.checked,loop:play12Playback.roundBoard.controlState()}));
assert.equal(initial.original,0);assert.equal(initial.metro,false);
assert.equal(initial.loop.loop,false);assert.equal(initial.loop.precount,false);
checks.push('Practice introduction displays Off with both hands On, Loop and Pre-count Off');
await shot('03-practice-whole');
const board = await p.locator('#practice-loop-board').boundingBox();
const topRow = await p.locator('#practice-board').boundingBox();
const timeline = await p.locator('#round-timeline').boundingBox();
const lower = await p.locator('#round-precount-toggle').boundingBox();
const skip = await skipButton.boundingBox();
assert(topRow.y + topRow.height <= timeline.y && timeline.y + timeline.height <= lower.y && lower.y + lower.height <= board.y + board.height);
assert(skip.x >= board.x + board.width || skip.x + skip.width <= board.x || skip.y + skip.height <= board.y || skip.y >= board.y + board.height,
  JSON.stringify({board,skip}));
await skipButton.click({trial:true});
await p.reload();await p.waitForFunction(()=>window.play12Playback);await p.locator('#onboarding-continue').click();await p.waitForFunction(()=>document.querySelector('#play12-score svg')?.getBoundingClientRect().height>0);assert.deepEqual(await p.evaluate(()=>courseLoadErrors),[]);checks.push('real saved progress resumed after reload');await guide('enable');
await p.getByText(isEnglish ? 'Now turn on Practice.' : 'Теперь включи практику', {exact:true}).waitFor();
assert.equal(await p.locator('#practice-board-mode').innerText(), isEnglish ? 'Practice' : 'Практика');
await shot('03-practice-localized');
assert(await skipButton.isVisible() && await skipButton.isEnabled());await skipButton.click({trial:true});await p.locator('#practice-board-mode').click();await guide('hand');assert.equal((await practice()).practiceLeftHandEnabled,true);
await p.locator('#practice-right-hand').click();
assert.equal((await state()).practiceGuideStage,'hand');
await p.locator('#practice-right-hand').click();
await shot('03-hand-choice');
await p.locator('#practice-left-hand').click();await guide('ready');await shot('03-practice-play');
}
if (targetOnly) {
  await skipTask('practice','metronome-info');
} else if (skipMusic) {
  await visualMatrix('practice-task');
  await skipTask('practice','metronome-info');
  await visualMatrix('metronome');
} else {
  await perform('metronome-info');
  assert((await state()).successes['practice-start']);
}
await shot('04-metronome-whole');
if(!explore){
  await guide('metronome-tempo');await shot('04-bpm-information');
  await p.locator('#tempo-navigator button').first().click();await guide('metronome-on');
  await p.locator('#tempo-metronome').click();
}
await guide('metronome-play');
if(explore){assert.equal((await earlySettings()).tempo,explored.tempo);assert(!(await state()).successes['metronome-song']);}if (skipMusic || targetOnly) await skipTask('metronome','round-info');
else { await perform('round-info');assert.equal((await state()).metronomeStreak,5);checks.push('metronome completed after five accepted actions, before whole-song end'); }
const rangeSetup=()=>p.evaluate(()=>play12Playback.roundBoard.controlState());
const demoCopy=isEnglish
  ? 'You can practise a section of the piece in a loop by setting the first and last rounds.'
  : 'Можно тренировать отдельный фрагмент композиции в цикле, задав начальный и конечный раунды.';
const taskCopy=isEnglish
  ? 'Select rounds 3 to 6 and play this section once.'
  : 'Выбери раунды с 3-го по 6-й и сыграй этот фрагмент один раз.';
await p.getByText(demoCopy,{exact:true}).waitFor();
await p.waitForFunction(()=>{
  const card=document.getElementById('onboarding-listen-coach');
  const frame=document.getElementById('round-loop-frame');
  const bounds=id=>document.getElementById(id).getBoundingClientRect();
  const intersects=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  const c=card.getBoundingClientRect(), controls=bounds('round-range-controls'), range=frame.getBoundingClientRect();
  const zone=frame.closest('.training-zone').getBoundingClientRect();
  const visibleInZone=r=>r.left>=0 && r.right<=innerWidth && r.top>=zone.top-1 && r.bottom<=zone.bottom+1;
  return card.classList.contains('has-dismiss-timer') && !frame.hidden &&
    range.width>0 && visibleInZone(controls) && visibleInZone(range) &&
    !intersects(c,controls) && !intersects(c,range) &&
    document.querySelectorAll('.mvp-coach-spotlight mask g rect').length>=2;
},null,{timeout:5000});
assert.equal(await p.locator('#round-from').innerText(),'3');
assert.equal(await p.locator('#round-to').innerText(),'6');
assert.deepEqual(await p.locator('[data-lesson-boundary]').evaluateAll(nodes=>nodes.map(n=>n.dataset.round)),['3','6']);
const displayedSetup=await rangeSetup();
await shot('05-range-demo');
if(explore && !wrongRange){
  await guide('round-practice');
  assert.deepEqual([(await rangeSetup()).from,(await rangeSetup()).to,(await rangeSetup()).loop],[3,6,true]);
  assert(!(await state()).successes['round-song']);
} else {
  await guide('round-setup');
  await p.getByText(taskCopy,{exact:true}).waitFor();
  assert.deepEqual(await rangeSetup(),displayedSetup);
  await shot('05-range-task');
  if(!(await rangeSetup()).loop)await p.locator('#round-loop-toggle').click();
  await selectRange(3,6);
}
assert.equal((await rangeSetup()).precount,false);await guide('round-practice');await shot('05-round-practice');
if(interrupt){
  const start = async () => {
    await zone(1);
    await p.locator('#play').click();
    await p.waitForFunction(()=>play12Playback.waitingForInput || play12Playback.clock.running);
  };
  const stillIncomplete = async () => {
    assert.equal((await state()).onboardingStep,'TRY_IT_YOURSELF');
    assert(!(await state()).successes['round-song']);
  };
  await start();await p.locator('#pause').click();await stillIncomplete();
  await start();await p.locator('#restart').click();await stillIncomplete();
  await start();await zone(2);await p.locator('#practice-left-hand').click();await stillIncomplete();
  await p.locator('#practice-left-hand').click();
  await start();await zone(2);await p.locator('#practice-board-mode').click();await stillIncomplete();
  await p.locator('#practice-board-mode').click();
  await start();await zone(2);await p.locator('#round-to-minus').click();await guide('round-setup');await stillIncomplete();
  await p.locator('#round-to-plus').click();await guide('round-practice');
  await start();await zone(2);await p.locator('#round-loop-toggle').click();await guide('round-setup');await stillIncomplete();
  await p.locator('#round-loop-toggle').click();await guide('round-practice');
  await start();await zone(1);await p.locator('#tempo-navigator button').first().click();await stillIncomplete();
  await p.locator('#pause').click();
  checks.push('Pause, Restart, changed hand, Practice, range, Loop and BPM preserve an uncompleted round task');
}
if (skipMusic) await skipTask('rounds','final-instruction');
else { await perform('final-instruction');assert.equal((await state()).roundPasses,1);checks.push('one completed pass of rounds 3–6'); }await shot('06-final-instruction');if(targetOnly){assert.deepEqual(errors,[]);console.log(checks);await b.close();return;}await guide('final-practice');if (skipMusic) await skipTask('final','completed');
else await perform('completed');assert((await state()).onboardingCompleted);await shot('06-complete');const completed=await state();for(const id of ['practice-song','metronome-on','round-song','final-song'])assert.equal(Boolean(completed.successes[id]), !skipMusic || id === 'metronome-on');assert.deepEqual(errors,[]);fs.writeFileSync(out+'/course.json',JSON.stringify({checks,errors,completed,geometry:await geometry(),input:'native browser mouse, keyboard and emulated touch on screen piano; no hardware'},null,2));console.log(checks);await b.close();})().catch(e=>{console.error(e);process.exit(1)});
