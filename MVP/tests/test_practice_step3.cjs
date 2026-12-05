// Run with Node. Uses the production controller with a deterministic audio clock.
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const renderer = path.join(__dirname, '../renderer');
class Element {
  constructor(dataset = {}) { this.dataset = dataset; this.checked = false; this.value = '0'; this.disabled = false; this.hidden = false; this.handlers = {}; this.style = {setProperty(){}}; this.classList = {add(){},remove(){},toggle(){},contains(){return false;}}; }
  addEventListener(name, fn) { this.handlers[name] = fn; }
  removeEventListener(name,fn) { if(this.handlers[name]===fn)delete this.handlers[name]; }
  click() { if (!this.disabled) this.handlers.click?.({target:this}); }
  setAttribute(name,value) { this[name] = value; }
  getBoundingClientRect() {return {top:0,left:0,right:100,width:100,height:42};}
  appendChild(child){child.parentElement=this;return child;}
  prepend(child){return this.appendChild(child);}
  querySelector(){return null;}
  querySelectorAll() {return [];}
  closest(){return null;}
}
class AudioContext {
  constructor(){this.currentTime=0;this.state='running';this.destination={};this.sampleRate=48000;}
  resume(){return Promise.resolve();}
  createGain(){return {gain:{value:0,setValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){}},connect(){return this;}};}
  createOscillator(){const handlers=[];return {frequency:{value:0,setValueAtTime(value){this.value=value;}},connect(){return this;},start(at){this.startAt=at;},stop(at){this.stopAt=at;},addEventListener(event,fn){if(event==='ended')handlers.push(fn);},finish(){handlers.forEach(fn=>fn());}};}
  createBuffer(channels,frames){const data=Array.from({length:channels},()=>new Float32Array(frames));return {getChannelData:index=>data[index]};}
  createBufferSource(){return {connect(){return this;},start(at){this.startAt=at;},stop(at){this.stopAt=at;}};}
}
function load(extra={}) {
  const window = {AudioContext, dispatchEvent(){}, ...extra};
  const sandbox = {window, document:{handlers:{},addEventListener(name,fn){this.handlers[name]=fn;}}, ResizeObserver: class {observe(){}}, requestAnimationFrame(){return 1;},cancelAnimationFrame(){},setTimeout(){},setInterval(){return 1;},clearInterval(){},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}},console};
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(renderer,'play12-playback.js'),'utf8'),sandbox);
  return {window,sandbox};
}
function make(events=[['R',72,0],['L',48,0],['L',50,1],['R',74,2]], zero=24, metronome=false) {
  const {window,sandbox}=load();
  const groups=events.map(([hand,midi,start],i)=>new Element({hand,midi:String(midi),eventId:String(i),globalStartQuarters:String(start),durationQuarters:'1',dynamic:'mf'}));
  const svg=new Element({totalQuarters:'8',stepQuarters:'1',cellHeight:'42',timelineOriginY:'0'}); svg.querySelectorAll=()=>groups;
  const options={svg,initialBpm:60,referenceZeroNote:24,runtimeZeroNote:zero,timelineOffset:0,rounds:[{start:0,end:8,beatQuarters:1,beats:4,measureQuarters:4}]};
  for(const name of ['stage','playline','playButton','pauseButton','restartButton','bpmInput','positionOutput','metronomeInput','countInInput','musicAudioInput','practiceModeInput','previousRoundButton','nextRoundButton','loopInput','loopGapInput','loopStartInput','loopEndInput','metronomeVolumeInput','pulse','progressHead','timecode']) options[name]=new Element();
  options.musicAudioInput.checked=true;
  if(metronome) Object.assign(options,{metronomeButton:new Element(),bpmMinus:new Element(),bpmPlus:new Element(),beatLamp:new Element(),originalTempo:60});
  const c=window.Play12Playback.start(options);
  const scheduled=[];
  c.audio.scheduleNote=(e,when,duration)=>scheduled.push({id:e.id,hand:e.hand,midi:e.midi,start:e.start,when,duration});
  const originalNoteOn=c.audio.noteOn.bind(c.audio);
  c.audio.noteOn=(key,midi,...args)=>{
    if(key.startsWith('robot:')) { const e=c.events.find(e=>`robot:${e.id}`===key); scheduled.push({...e}); }
    return originalNoteOn(key,midi,...args);
  };
  return {c,window,sandbox,scheduled};
}
function configure(c,left=false,right=true){c.setPracticeSettings({practiceModeEnabled:true,practiceLeftHandEnabled:left,practiceRightHandEnabled:right});}
test('Visibility change cancels metronome sources without changing BPM or restarting on return',()=>{
  const {c,sandbox}=make(undefined,24,true);
  c.setMetronome(true);
  assert(c.metronomeAudio.sources.size>0);
  const bpm=c.clock.bpm;
  sandbox.document.visibilityState='hidden';
  sandbox.document.handlers.visibilitychange();
  assert.equal(c.metronomeInput.checked,false);
  assert.equal(c.metronomeAudio.sources.size,0);
  assert.equal(c.metronomeAudio.pendingBeatVisuals.length,0);
  sandbox.document.visibilityState='visible';
  sandbox.document.handlers.visibilitychange();
  assert.equal(c.metronomeInput.checked,false);
  assert.equal(c.clock.bpm,bpm);
});

test('RH user / LH robot; wrong note waits and correct mouse Note On resumes',async()=>{
  const {c,scheduled}=make();configure(c);await c.play();
  assert.equal(c.waitingForInput.start,0);assert.deepEqual(scheduled.map(e=>e.hand),['L']);
  c.handleNoteOn(71,100,'mouse',1);assert.equal(c.clock.running,false);
  c.handleNoteOn(72,100,'mouse',2);assert.equal(c.clock.running,true);assert.equal(c.expectedPracticeEvent.start,2);
  c.audioContext.currentTime=1;c.scheduleAhead();assert(scheduled.some(e=>e.hand==='L'&&e.start===1));assert(!scheduled.some(e=>e.hand==='R'));
});
test('LH-only filtering and robot RH at boundary',async()=>{
  const {c,scheduled}=make();configure(c,true,false);await c.play();
  assert(c.practiceEvents.every(e=>e.events.every(n=>n.hand==='L')));assert(scheduled.some(e=>e.hand==='R'));
  assert.equal(c.acceptPracticeInput(72),false);assert.equal(c.acceptPracticeInput(48),true);
});
test('Both hands require the full simultaneous pitch set',async()=>{
  const {c}=make();configure(c,true,true);await c.play();
  c.acceptPracticeInput(72);assert(c.waitingForInput);c.acceptPracticeInput(48);assert.equal(c.waitingForInput,null);
});
test('Cannot turn off the last active hand; no invented skill',()=>{
  const {c}=make();configure(c);assert.equal(c.setPracticeSettings({practiceRightHandEnabled:false}),false);
  assert.equal(c.getPracticeSettings().practiceRightHandEnabled,true);assert.equal(c.getPracticeSettings().activeSkillId,null);assert.equal(c.getPracticeSettings().oneSkillMode,false);
});
test('Pause clears partial chord but preserves expected event; paused input cannot resume',async()=>{
  const {c}=make();configure(c,true,true);await c.play();const expected=c.waitingForInput;c.acceptPracticeInput(72);c.requestPause();
  assert.equal(c.expectedPracticeEvent,expected);assert.equal(expected.matchedPitches.size,0);assert.equal(c.acceptPracticeInput(48),false);assert.equal(c.clock.running,false);
  await c.play();assert.equal(c.waitingForInput,expected);c.acceptPracticeInput(48);assert(c.waitingForInput);c.acceptPracticeInput(72);assert(c.clock.running);
});
test('Restart retains settings and resets expected event',async()=>{
  const {c}=make();configure(c);await c.play();c.acceptPracticeInput(72);c.restart();
  assert(c.practiceEnabled());assert.equal(c.practiceSettings.practiceLeftHandEnabled,false);assert.equal(c.clock.position,0);assert.equal(c.expectedPracticeEvent.start,0);assert.equal(c.expectedPracticeEvent.completed,false);assert.equal(c.clock.running,false);
});
test('Practice OFF from wait resumes ordinary playback, then ON rearms',async()=>{
  const {c,scheduled}=make();configure(c);await c.play();c.setPracticeSettings({practiceModeEnabled:false});
  assert.equal(c.waitingForInput,null);assert.equal(c.clock.ceiling,Infinity);assert(c.clock.running);assert(scheduled.some(e=>e.hand==='R'));
  c.setPracticeSettings({practiceModeEnabled:true});assert(c.waitingForInput);
});
test('Practice OFF while manually paused remains paused',async()=>{
  const {c}=make();configure(c);await c.play();c.requestPause();c.setPracticeSettings({practiceModeEnabled:false});assert.equal(c.clock.running,false);
});
test('Practice Piano View paints only held user input, never expected or robot playback',async()=>{
  const {c}=make();const active={playback:[],mouse:[],midi:[]};
  c.pianoView={setActiveMidis(midis,source='playback'){active[source]=[...midis];}};
  configure(c);await c.play();
  assert.deepEqual(active.playback,[]);
  c.handleNoteOn(71,100,'mouse',1);assert.deepEqual(active.mouse,[71]);assert.deepEqual(active.playback,[]);
  c.handleNoteOff(71,'mouse',1);assert.deepEqual(active.mouse,[]);
  c.handleNoteOn(70,100,'midi',2);assert.deepEqual(active.midi,[70]);
  c.handleNoteOff(70,'midi',2);assert.deepEqual(active.midi,[]);
});
test('Runtime zero uses effective pitch, including changing zero while waiting',async()=>{
  const {c}=make(undefined,26);configure(c);await c.play();assert.equal(c.acceptPracticeInput(72),false);assert.equal(c.acceptPracticeInput(74),true);
  c.restart();await c.play();c.setRuntimeZeroNote(25);assert.equal(c.acceptPracticeInput(74),false);assert.equal(c.acceptPracticeInput(73),true);
});
test('Physical MIDI message code path shares the same gate and Note Off',async()=>{
  const {c,window,sandbox}=make();configure(c);await c.play();
  vm.runInContext(readFileSync(path.join(renderer,'web-midi-diagnostic.js'),'utf8'),Object.assign(sandbox,{navigator:{requestMIDIAccess(){}}}));
  const fields={};const midi=window.Play12MidiDiagnostic.create({root:{querySelector:id=>fields[id] ||= new Element()},enableButton:new Element(),pianoView:{keys:new Map([[72,true],[71,true]])},noteEvents:c});
  const input={id:'test-controller',name:'Simulated input',manufacturer:'test'};
  midi.handleMessage({data:[0x90,71,100]},input);assert(c.waitingForInput);
  midi.handleMessage({data:[0x90,72,100]},input);assert(c.clock.running);
  midi.handleMessage({data:[0x90,72,0]},input);assert.equal(midi.activeMidiNotes.has(72),false);
});
test('No duration gate; early tolerance and repeated pitch events',async()=>{
  const {c}=make([['R',72,0],['R',72,1]]);configure(c);await c.play();c.acceptPracticeInput(72);
  assert.equal(c.acceptPracticeInput(72),false);c.audioContext.currentTime=.9;assert.equal(c.acceptPracticeInput(72),true);assert.equal(c.expectedPracticeEvent,null);
});
test('Practice engine emits semantic accepted, wrong-input and interruption events',async()=>{
  const {c,window}=make();const events=[];window.dispatchEvent=event=>events.push(event);configure(c);await c.play();
  c.acceptPracticeInput(71);assert.equal(events.at(-1).type,'play12:practice-wrong-input');assert.equal(events.at(-1).detail.source,'user');
  c.acceptPracticeInput(72);assert.equal(events.at(-1).type,'play12:practice-event-complete');assert.equal(events.at(-1).detail.round,1);assert.equal(events.at(-1).detail.source,'user');
  c.requestPause();assert.equal(events.at(-1).type,'play12:practice-interruption');assert.equal(events.at(-1).detail.action,'pause');
  c.restart();assert.equal(events.at(-1).detail.action,'restart');
});
test('Natural end can replay a fresh Practice pass without Restart',async()=>{
  const {c}=make([['R',72,0]]);configure(c);await c.play();c.acceptPracticeInput(72);c.audioContext.currentTime=9;c.tick();assert.equal(c.clock.position,8);await c.play();assert(c.waitingForInput);assert.equal(c.waitingForInput.start,0);
});
test('Approved manual RH has no simultaneous note set; source remains 9 rounds',()=>{
  const doc=JSON.parse(readFileSync(path.join(__dirname,'../examples/when_the_saints_manual.play12.json')));
  const measures=doc.score.parts[0].measures;assert.equal(measures.length,9);
  for(const m of measures){const starts=m.events.filter(e=>e.kind==='note'&&e.hand==='R').map(e=>e.start_quarters);assert.equal(new Set(starts).size,starts.length);}
});
function expire(h,delay){const entry=[...h.timers.entries()].find(([,t])=>t.delay===delay);assert(entry,`missing ${delay}ms timer`);h.timers.delete(entry[0]);entry[1].fn();}
function onboarding(saved=null, midiDiagnostic=null, layoutSpy=null) {
  const {c,window,sandbox}=make();const keydown=sandbox.document.handlers.keydown;const nodes=new Map();
  c.rounds=Array.from({length:9},(_,i)=>({start:i,end:i+1,beatQuarters:1,beats:4,measureQuarters:4}));
  const node=id=>{if(!nodes.has(id)) {const e=new Element(); const classes=new Set();e.classList={add(...xs){xs.forEach(x=>classes.add(x));},remove(...xs){xs.forEach(x=>classes.delete(x));},toggle(x,on){on ? classes.add(x):classes.delete(x);},contains(x){return classes.has(x);}};e.removeAttribute=name=>delete e[name];e.animate=()=>{};e.appendChild=child=>child.parentElement=e;e.insertBefore=e.appendChild;e.prepend=e.appendChild;nodes.set(id,e);}return nodes.get(id);};
  const root=node('root');root.querySelector=node;const progress=[1,2,3,4,5,6].map(n=>{const e=node(`progress${n}`);e.dataset.progressStep=String(n);return e;});
  node('#practice-board').querySelector=selector=>['#practice-board-mode','#practice-left-hand','#practice-right-hand'].includes(selector)?node(selector):null;
  const tutorialQuery=root.querySelector;root.querySelector=selector=>['#practice-board-mode','#practice-left-hand','#practice-right-hand'].includes(selector)?null:tutorialQuery(selector);
  const views=['WELCOME','MIDI_CONNECT','LISTEN_AND_CONTROL'].map(n=>{const e=node(n);e.dataset.onboardingView=n;return e;});
  root.querySelectorAll=q=>q==='[data-progress-step]'?progress:q==='[data-onboarding-view]'?views:[];
  const values=new Map(saved?[['play12.onboarding.state.v1',JSON.stringify(saved)]]:[]);
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),get length(){return values.size;},key:i=>[...values.keys()][i]};
  const documentListeners={};const listeners={};const timers=new Map();let timerId=0;
  window.addEventListener=(name,fn)=>(listeners[name] ||= []).push(fn);window.dispatchEvent=event=>(listeners[event.type]||[]).forEach(fn=>fn(event));
  window.setTimeout=(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;};
  Object.assign(sandbox,{document:{body:node('body'),documentElement:node('html'),addEventListener(type,fn){(documentListeners[type] ||= []).push(fn);},removeEventListener(){},createElement:()=>new Element(),getElementById:id=>id==='play12-onboarding'?root:node('#'+id)},URLSearchParams,location:{hostname:'127.0.0.1',search:''},Event:class{constructor(type){this.type=type;}},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}},clearTimeout:id=>timers.delete(id)});
  window.Play12Coach={create:()=>({show(){},stop(){}})};
  if(layoutSpy)window.Play12TutorialLayout={create:()=>layoutSpy};
  vm.runInContext(readFileSync(path.join(renderer,'training-shell.js'),'utf8'),sandbox);
  vm.runInContext(readFileSync(path.join(renderer,'play12-onboarding.js'),'utf8'),sandbox);
  node('#round-ok12').hidden=true;
  const controller=window.Play12Onboarding.create({root,startButton:node('start'),continueButton:node('continue'),storage});
  const pianoView={mount:null,ranges:[],setRange(left,right){this.ranges.push([left,right]);},syncContainer(){}};
  c.roundBoard={root:node('#round-loop-board'),successes:new Set(),passes:0,update(){},pulse(){},
    showLessonRange(from,to){this.lessonRange=from==null?null:[from,to];},
    startLessonRange(){this.showLessonRange();c.loopInput.checked=true;c.loopStartInput.value='0';c.loopEndInput.value='1';},
    controlState(){return {currentRound:Math.max(1,c.rounds.findIndex(r=>c.clock.position>=r.start&&c.clock.position<r.end)+1),from:Number(c.loopStartInput.value)+1,to:Number(c.loopEndInput.value)+1,loop:c.loopInput.checked,precount:c.countInInput.checked};},setTraining(active,passes,options={}){this.active=active;this.root.classList.toggle('is-training',active);this.passes=passes;this.taskRounds=options.rounds||[];if(!active)this.successes.clear();},setPasses(passes){this.passes=passes;},setRoundSuccess(round,on){on?this.successes.add(round):this.successes.delete(round);},clearTrainingSuccess(){this.successes.clear();},pulseCompleteChain(){this.pulses=(this.pulses||0)+1;}};
  c.setPracticeTimingStrict=strict=>{c.practiceTimingStrict=strict!==false;};
  c.stage.parentElement=node('home');controller.connectRuntime({playback:c,noteEvents:c,stage:c.stage,midiDiagnostic,pianoView});
  return {controller,c,node,root,values,window,timers,keydown,pianoView,documentListeners};
}
test('Saved tutorial state cannot expose Skip on the initial Continue screen',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'playing',inputMode:'demo'});
  assert.equal(h.root.dataset.visibleStep,'WELCOME');assert.equal(h.node('#onboarding-skip').hidden,true);
  h.controller.continueSession();assert.equal(h.root.dataset.visibleStep,'TRY_IT_YOURSELF');assert.equal(h.node('#onboarding-skip').disabled,false);
});
test('A/B: natural Listen → Zero → Step 3; no autoplay, delayed guide, actual controls advance',async()=>{
 const h=onboarding();h.controller.startNew();h.node('#onboarding-demo').handlers.click();
 h.c.beforeTutorialPlay();
 const notifyPlayback = snapshot => { for (const listener of h.c.stateListeners) listener(snapshot); };
 notifyPlayback({state:'playing',position:1,running:true});
 h.c.onTutorialPause();
 notifyPlayback({state:'paused',position:2,running:false});
 assert.equal(h.controller.getState().successes['listen-complete'],undefined);
 assert.equal(h.node('#round-ok12').hidden,true);
 notifyPlayback({state:'playing',position:2,running:true});
 const ended = {state:'paused',position:8,running:false,ended:true};
 notifyPlayback(ended);
 notifyPlayback(ended);
 assert.equal(h.controller.getState().onboardingStep,'LISTEN_AND_CONTROL');
 assert.equal(h.controller.getState().successes['listen-complete'],true);
 assert.equal(h.node('#round-ok12').hidden,false);
 assert.equal([...h.timers.values()].filter(timer => timer.delay === 950).length,1);
 expire(h,950);
 assert.equal(h.node('#round-ok12').hidden,true);
 assert.equal(h.controller.getState().zeroSetupStage,'intro');assert.match(h.node('#onboarding-listen-prompt').innerHTML,/starting point/);expire(h,6000);assert.equal(h.controller.getState().zeroSetupStage,'button');
 h.window.dispatchEvent({type:'play12:zero-ui-open'});h.window.dispatchEvent({type:'play12:zero-confirmed'});expire(h,950);assert.equal(h.controller.getState().zeroSetupStage,'cards');h.node('#onboarding-skip').handlers.click();
 assert.equal(h.controller.getState().practiceGuideStage,'practice-info');assert.match(h.node('#onboarding-listen-prompt').innerHTML,/This is the Practice panel/);expire(h,6000);assert.equal(h.c.clock.running,false);
 h.node('#practice-board-mode').handlers.click();expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'hand');h.node('#practice-left-hand').handlers.click();expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'ready');
 await h.c.play();h.c.acceptPracticeInput(72);h.c.audioContext.currentTime=2;h.c.tick();h.c.acceptPracticeInput(74);h.c.audioContext.currentTime=10;h.c.tick();expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'metronome-info');
});

test('Practice settings persist in existing key; Continue restores and Start re-teaches',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'playing',practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,inputMode:'demo',chooseZeroCompleted:true});
  h.controller.continueSession();assert(h.c.practiceEnabled());assert.equal(h.c.practiceSettings.practiceLeftHandEnabled,false);
  h.node('#practice-left-hand').handlers.click();const saved=JSON.parse(h.values.get('play12.onboarding.state.v1'));assert.equal(saved.practiceLeftHandEnabled,true);
  assert.deepEqual([...h.values.keys()].sort(),['play12.onboarding.state.v1','play12.session.exists.v1']);
  h.controller.startNew();assert.equal(h.c.practiceEnabled(),true);assert.equal(h.c.practiceSettings.practiceLeftHandEnabled,true);assert.equal(h.c.practiceSettings.practiceRightHandEnabled,true);
});
test('Penultimate Y playback and Practice use orange Y for every runtime zero',async()=>{
  const doc=JSON.parse(readFileSync(path.join(__dirname,'../examples/when_the_saints_manual.play12.json')));
  const note=doc.score.parts[0].measures[7].events.find(e=>e.id==='manual.m7.e52');
  for(let zero=21;zero<=32;zero++){
    const {c,scheduled}=make([['L',note.pitch.midi,0],['L',55,0]],zero);
    await c.play();assert(scheduled.some(e=>e.midi===47+zero-24));
    c.restart();configure(c,true,false);await c.play();
    assert.equal(c.acceptPracticeInput(59+zero-24),false);
    assert.equal(c.acceptPracticeInput(47+zero-24),true);
    assert(c.waitingForInput);c.acceptPracticeInput(55+zero-24);assert(c.clock.running);
  }
});
test('Long robot notes keep one attack across two gates and Pause/Resume, for either hand',async()=>{
  for(const userHand of ['L','R']){
    const robotHand=userHand==='L'?'R':'L';
    const {c,scheduled}=make([[robotHand,72,0],[userHand,48,1],[userHand,50,2]]);
    c.events[0].duration=4;configure(c,userHand==='L',userHand==='R');await c.play();
    const voice=c.audio.voices.get('robot:0');assert(voice);assert.equal(scheduled.length,1);
    c.audioContext.currentTime=1;c.tick();assert(c.waitingForInput);assert.equal(c.audio.voices.get('robot:0'),voice);
    c.acceptPracticeInput(48);assert.equal(scheduled.length,1);
    c.requestPause();assert.equal(c.audio.voices.get('robot:0'),voice);await c.play();assert.equal(c.audio.voices.get('robot:0'),voice);
    c.audioContext.currentTime=2;c.tick();assert(c.waitingForInput);c.acceptPracticeInput(50);assert.equal(scheduled.length,1);
    c.audioContext.currentTime=4;c.scheduleAhead();assert.equal(c.robotEvents.get('0').status,'completed');voice.oscillators[0].finish();assert.equal(c.audio.voices.has('robot:0'),false);
    c.restart();assert.equal(c.robotEvents.size,0);await c.play();assert.equal(scheduled.length,2);
  }
});
test('Unlocked steps navigate without progress loss; Continue chooses 3 after revisiting 1/2',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',chooseZeroCompleted:true,listenFragmentCompleted:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,practiceGuideStage:'playing',inputMode:'demo'});
  h.values.set('play12.zero_note.midi','26');h.values.set('play12.zero_note.pitch_class','2');
  h.controller.continueSession();assert.equal(h.root.dataset.onboardingStep,'TRY_IT_YOURSELF');
  assert.equal(h.node('progress4')['aria-disabled'],'true');h.node('progress4').handlers.click();assert.equal(h.root.dataset.onboardingStep,'TRY_IT_YOURSELF');
  h.node('progress1').handlers.click();assert.equal(h.root.dataset.onboardingStep,'LISTEN_AND_CONTROL');assert.equal(h.c.getPracticeSettings().practiceModeEnabled,true);assert(h.controller.getState().chooseZeroCompleted);
  h.controller.continueSession();assert.equal(h.root.dataset.onboardingStep,'TRY_IT_YOURSELF');assert(h.c.practiceEnabled());assert.equal(h.c.practiceSettings.practiceLeftHandEnabled,false);
  h.node('progress2').handlers.click();assert.equal(h.root.dataset.onboardingStep,'CHOOSE_ZERO');h.node('progress3').handlers.click();assert.equal(h.root.dataset.onboardingStep,'TRY_IT_YOURSELF');
  assert.equal(h.values.get('play12.zero_note.midi'),'26');assert.equal(h.values.get('play12.zero_note.pitch_class'),'2');
});
test('Recalibrating MIDI returns to the current exercise without changing the guide',()=>{
  let begin=0;
  const midi={enable(){},beginCalibration(){begin++;},currentStatus:{status:'connected'}};
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-setup',roundUnlocked:true,
    highestUnlockedStep:5,midiVerified:true,inputMode:'midi'},midi);
  h.controller.continueSession();
  h.window.dispatchEvent({type:'play12:manual-recalibrate'});
  assert.equal(begin,1);
  assert.equal(h.controller.getState().onboardingStep,'MIDI_CONNECT');
  h.node('#onboarding-midi-calibration-continue').handlers.click();
  assert.equal(h.controller.getState().onboardingStep,'TRY_IT_YOURSELF');
  assert.equal(h.controller.getState().practiceGuideStage,'round-setup');
});
test('Returning verified MIDI checks current availability and reconnects without tutorial',()=>{
  let listener, calls=0;
  const midi={currentStatus:{status:'no-input'},enable(){calls++;listener({status:'no-input'});},addStatusListener(fn){listener=fn;return ()=>{};}};
  const h=onboarding({onboardingStep:'LISTEN_AND_CONTROL',chooseZeroCompleted:true,listenFragmentCompleted:true,midiVerified:true,inputMode:'midi',practiceGuideStage:'playing'},midi);
  h.controller.continueSession();assert.equal(calls,1);assert.equal(h.root.dataset.onboardingStep,'TRY_IT_YOURSELF');assert(h.controller.getState().midiVerified);assert.equal(h.node('#returning-midi').hidden,false);
  listener({status:'connected'});assert.equal(h.node('#returning-midi').hidden,true);
  listener({status:'no-input'});assert.equal(h.node('#returning-midi').hidden,false);assert.match(h.node('#returning-midi-message').innerHTML,/MIDI keyboard connection lost/);h.node('#returning-midi-retry').handlers.click();assert.equal(calls,2);assert.equal(h.root.dataset.onboardingStep,'TRY_IT_YOURSELF');
});
test('Skip stays hidden through MIDI calibration; exact ranges render without note names',()=>{
  let calibrationListener,statusListener;let retries=0,accepted=0;
  const midi={currentStatus:{status:'connected'},getCalibration:()=>null,enable(){statusListener({status:'connected'});},beginCalibration(){calibrationListener({type:'capture-left'});},retryCalibration(){retries++;},confirmRange(){accepted++;},useUnusualRange(){accepted++;},
    addStatusListener(fn){statusListener=fn;return ()=>{};},addCalibrationListener(fn){calibrationListener=fn;return ()=>{};}};
  const h=onboarding(null,midi);h.controller.startNew();h.node('#onboarding-midi-ready').handlers.click();
  for(const listener of h.c.noteListeners) listener({type:'note-on',source:'midi',velocity:100,midiNote:60});
  h.node('#onboarding-midi-continue').handlers.click();
  assert.equal(h.node('#onboarding-skip').hidden,true);
  for(const type of ['capture-left','capture-right']){calibrationListener({type});assert.equal(h.node('#onboarding-skip').hidden,true);}
  for(const sample of [
    {type:'confirm',range:{leftMidi:36,rightMidi:84,keyCount:49}},
    {type:'confirm',range:{leftMidi:29,rightMidi:89,keyCount:61}},
    {type:'confirm',range:{leftMidi:21,rightMidi:108,keyCount:88}},
    {type:'unusual',range:{leftMidi:34,rightMidi:84,keyCount:51}}
  ]){
    calibrationListener(sample);assert.deepEqual(h.pianoView.ranges.at(-1),[sample.range.leftMidi,sample.range.rightMidi]);
    const target=sample.type==='unusual'?'#onboarding-midi-unusual-count':'#onboarding-midi-key-count';
    assert.equal(h.node(target).textContent,`We detected ${sample.range.keyCount} keys.`);
    assert(!/[A-G][#b]?\d|MIDI|→/.test(h.node(target).textContent));assert.equal(h.node('#onboarding-skip').hidden,true);
  }
  h.node('#onboarding-midi-calibrate-unusual-retry').handlers.click();assert.equal(retries,1);
  h.node('#onboarding-midi-use-range').handlers.click();assert.equal(accepted,1);
  calibrationListener({type:'verify-function'});assert.equal(h.node('#onboarding-skip').hidden,true);
  calibrationListener({type:'complete'});assert.equal(h.node('#onboarding-skip').hidden,true);
  h.node('#onboarding-midi-calibration-continue').handlers.click();assert.equal(h.node('#onboarding-skip').hidden,false);
});
test('Geometry extends inner clip to fixed Playback at top/middle/bottom scroll and resize',()=>{
  const {c,sandbox}=make();
  sandbox.document.body={classList:{contains:()=>true}};sandbox.getComputedStyle=()=>({borderLeftWidth:'1'});
  const shell=new Element(), cell=new Element();cell.getAttribute=()=> '24';
  c.svg.isConnected=true;c.svg.parentElement=new Element();c.svg.querySelector=()=>cell;c.svg.querySelectorAll=()=>Array(10).fill(cell);
  c.stage.querySelector=()=>shell;
  c.pianoView={mount:new Element(),setActiveMidis(){}};c.pianoView.mount.isConnected=true;
  for(const proportional of [false,true]) for(const top of [200,0,-450]) for(const boundary of [350,600]){
    c.stage.closest=selector=>selector!=='.is-proportional'||proportional;
    c.stage.getBoundingClientRect=()=>({top,left:0,right:300,width:300});
    c.playline.getBoundingClientRect=()=>({top:boundary,left:0,right:300,width:300});
    c.layoutCoreGeometry();
    assert.equal(top+parseFloat(c.svg.parentElement.style.height),boundary+1);
    assert.equal(shell.style.height,c.svg.parentElement.style.height);assert.equal(c.svg.parentElement.style.clipPath,proportional?'inset(0 -5px 0 0)':'inset(0 0 0 -5px)');
  }
});
test('Returning MIDI unavailable browser stays in Practice without a failed API call',()=>{
  const midi={currentStatus:{status:'unavailable'},enable(){throw Error('Unavailable API must not be called');},addStatusListener(){return ()=>{};}};
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',chooseZeroCompleted:true,midiVerified:true,inputMode:'midi'},midi);
  h.controller.continueSession();assert.equal(h.root.dataset.onboardingStep,'TRY_IT_YOURSELF');assert.equal(h.node('#returning-midi').hidden,false);
});
test('Robot Note Off is scheduled on audio time and finishes during a long gate, without retrigger',async()=>{
  const {c,scheduled}=make([['R',72,0],['L',48,.25],['L',50,2]]);configure(c,true,false);
  let offs=0;const originalOff=c.audio.noteOff.bind(c.audio);c.audio.noteOff=(key,...args)=>{if(key==='robot:0')offs++;return originalOff(key,...args);};
  await c.play();const voice=c.audio.voices.get('robot:0');
  assert.equal(offs,1);assert.equal(voice.oscillators[0].stopAt,1.025);
  c.audioContext.currentTime=.25;c.tick();assert(c.waitingForInput);
  c.audioContext.currentTime=10;voice.oscillators.forEach(o=>o.finish());c.tick();
  assert.equal(c.clock.position,.25);assert.equal(c.robotEvents.get('0').status,'completed');assert.equal(c.audio.voices.has('robot:0'),false);
  c.acceptPracticeInput(48);assert(c.clock.running);assert.equal(offs,1);assert.equal(scheduled.filter(e=>e.id==='0').length,1);
});
test('Chord accepts up to 150 ms inclusive; expired partial set never carries forward',async()=>{
  for(const span of [.11,.15,.151,.7]){
    const {c}=make([['R',60,0],['R',64,0],['R',67,0]],26);configure(c);await c.play();
    c.handleNoteOn(62,100,'midi',1);c.audioContext.currentTime=.055;c.handleNoteOn(66,100,'mouse',2);c.audioContext.currentTime=span;c.handleNoteOn(69,100,'midi',3);
    assert.equal(c.clock.running,span<=.15);
    if(span>.15){assert.equal(c.waitingForInput.matchedPitches.size,1);c.audioContext.currentTime=span+.05;c.acceptPracticeInput(62);c.audioContext.currentTime=span+.1;c.acceptPracticeInput(66);assert(c.clock.running);}
  }
});
test('Chord expiry clears on tick; wrong note cannot extend window; Restart clears candidate',async()=>{
  const {c}=make([['R',60,0],['R',64,0]]);configure(c);await c.play();c.acceptPracticeInput(60);
  c.audioContext.currentTime=.1;c.acceptPracticeInput(70);c.audioContext.currentTime=.151;c.tick();assert.equal(c.waitingForInput.matchedPitches.size,0);assert.equal(c.waitingForInput.candidateStartedAt,null);
  c.acceptPracticeInput(64);assert(c.waitingForInput);c.restart();assert.equal(c.expectedPracticeEvent.matchedPitches.size,0);assert.equal(c.expectedPracticeEvent.candidateStartedAt,null);
});
test('Skip advances past the Practice action without enabling Practice or awarding success',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'practice-info',inputMode:'demo'});
 h.controller.continueSession();
 const skip=()=>h.node('#onboarding-skip').handlers.click();
 skip();assert.equal(h.controller.getState().practiceGuideStage,'enable');
 skip();assert.equal(h.controller.getState().practiceGuideStage,'hand');
 assert.equal(h.c.practiceEnabled(),false);
 assert.equal(Boolean(h.controller.getState().successes['practice-enable']),false);
});
test('Action cards persist; Info cards share a 6s timeout and advance cleanly',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',chooseZeroCompleted:true,practiceGuideStage:'practice-info',inputMode:'demo'});h.controller.continueSession();assert.equal(h.controller.getState().practiceGuideStage,'practice-info');expire(h,6000);assert.equal(h.controller.getState().practiceGuideStage,'enable');assert.equal(h.timers.size,0);
 h.c.emitState();assert.equal(h.node('#onboarding-listen-coach').hidden,false);h.node('#practice-board-mode').handlers.click();assert.equal(h.node('#round-ok12').hidden,false);expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'hand');h.node('#practice-left-hand').handlers.click();expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'ready');assert.equal(h.timers.size,0);
});

test('A wrong hand toggle does not credit the hand task',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'hand',inputMode:'demo',practiceModeEnabled:true});
 h.controller.continueSession();
 h.node('#practice-right-hand').handlers.click();
 assert.equal(h.controller.getState().practiceGuideStage,'hand');assert(!h.controller.getState().successes['practice-hand']);
 h.node('#practice-right-hand').handlers.click();
 h.node('#practice-left-hand').handlers.click();expire(h,950);
 assert.equal(h.controller.getState().practiceGuideStage,'ready');
});
test('Card placement and actions persist; explanatory cards use the shared timeout',()=>{
 const h=onboarding();h.controller.startNew();h.node('#onboarding-demo').handlers.click();h.window.dispatchEvent({type:'play12:zero-confirmed'});expire(h,950);assert.equal(h.timers.size,0);h.node('#cards-ready').handlers.click();assert.equal(h.controller.getState().zeroSetupStage,'verify-yellow');h.node('#onboarding-skip').handlers.click();assert.equal(h.controller.getState().practiceGuideStage,'practice-info');expire(h,6000);assert.equal(h.controller.getState().practiceGuideStage,'enable');assert.equal(h.c.practiceEnabled(),false);
 h.node('#practice-board-mode').handlers.click();expire(h,950);h.node('#practice-left-hand').handlers.click();expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'ready');assert.equal(h.c.clock.running,false);
});

test('Restart onboarding and stage revisits cancel card timers and start a fresh instruction',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'enable',highestUnlockedStep:3,inputMode:'demo'});h.controller.continueSession();
  const old=[...h.timers.keys()];h.node('progress1').handlers.click();assert(old.every(id=>!h.timers.has(id)));h.node('progress3').handlers.click();assert.equal(h.node('#onboarding-listen-coach').hidden,false);
  h.controller.startNew();assert.equal(h.timers.size,0);assert.equal(h.root.dataset.onboardingStep,'MIDI_CONNECT');
});
test('Manual zero during card setup resumes instruction without a stale timeout dead end',()=>{
  const h=onboarding();h.controller.startNew();h.node('#onboarding-demo').handlers.click();h.window.dispatchEvent({type:'play12:zero-confirmed'});
  const feedback=[...h.timers.entries()].find(([,t])=>t.delay===950);assert.ok(feedback);h.timers.delete(feedback[0]);feedback[1].fn();
  h.window.dispatchEvent({type:'play12:zero-ui-open'});h.window.dispatchEvent({type:'play12:zero-confirmed'});
  assert.equal(h.controller.getState().zeroSetupStage,'cards');assert.equal(h.node('#onboarding-listen-coach').hidden,false);
  assert.equal(h.timers.size,0);assert.equal(h.controller.getState().zeroSetupStage,'cards');
  h.node('#cards-ready').handlers.click();assert.equal(h.controller.getState().zeroSetupStage,'verify-yellow');
  h.node('#onboarding-skip').handlers.click();assert.equal(h.controller.getState().practiceGuideStage,'practice-info');
});

test('P is blocked on pre-player screens and text input, with no Space transport fallback',async()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'playing',highestUnlockedStep:3,inputMode:'demo'});
  const press=(interactive=false)=>h.keydown({code:'KeyP',target:{closest:()=>interactive?{}:null},preventDefault(){},defaultPrevented:false});
  press();await Promise.resolve();assert.equal(h.c.clock.running,false);assert.equal(h.root.dataset.playbackShortcutsEnabled,'false');
  h.controller.startNew();press();await Promise.resolve();assert.equal(h.c.clock.running,false);
  h.node('#onboarding-midi-guide').handlers.click();press();await Promise.resolve();assert.equal(h.c.clock.running,false);
  h.node('#onboarding-demo').handlers.click();assert.equal(h.root.dataset.playbackShortcutsEnabled,'true');press(true);await Promise.resolve();assert.equal(h.c.clock.running,false);
  h.keydown({code:'Space',target:{closest:()=>null},preventDefault(){},defaultPrevented:false});await Promise.resolve();assert.equal(h.c.clock.running,false);
  press();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.c.clock.running,true);
});
test('Transport colors follow playing, paused, ready and ended instead of a fixed Play highlight',async()=>{
  const {c}=make();assert.equal(c.playButton['aria-pressed'],'false');assert.equal(c.pauseButton['aria-pressed'],'false');
  await c.play();assert.equal(c.playButton['aria-pressed'],'true');assert.equal(c.pauseButton['aria-pressed'],'false');
  c.pauseImmediate(2);assert.equal(c.playButton['aria-pressed'],'false');assert.equal(c.pauseButton['aria-pressed'],'true');
  c.restart();assert.equal(c.playButton['aria-pressed'],'false');assert.equal(c.pauseButton['aria-pressed'],'false');
  c.pauseImmediate(c.totalQuarters);assert.equal(c.playButton['aria-pressed'],'false');assert.equal(c.pauseButton['aria-pressed'],'false');
});
test('Manual Choose Zero confirm and Skip return to the exact Practice instruction and preferences',()=>{
 for(const guide of ['ready','playing','metronome-play','round-range','final-practice']){
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:guide,chooseZeroCompleted:true,highestUnlockedStep:6,metronomeUnlocked:true,roundUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,inputMode:'demo'});h.controller.continueSession();const before=h.controller.getState(),prefs=JSON.stringify(h.c.getPracticeSettings());h.c.loopInput.checked=true;h.c.loopStartInput.value='1';h.c.loopEndInput.value='3';
 h.window.dispatchEvent({type:'play12:zero-ui-open'});assert.equal(h.root.dataset.returnAfterZero,'ordinary');h.window.dispatchEvent({type:'play12:zero-confirmed'});assert.equal(h.controller.getState().practiceGuideStage,before.practiceGuideStage);assert.equal(h.controller.getState().highestUnlockedStep,before.highestUnlockedStep);assert.equal(JSON.stringify(h.c.getPracticeSettings()),prefs);assert.equal(h.c.loopStartInput.value,'1');assert.equal(h.c.loopEndInput.value,'3');assert.equal(h.node('#round-ok12').hidden,true);
 }
});

test('Direct Step 3 and Continue initialize board; skipped Step 2 is completed without a fake selection',()=>{
  const h=onboarding({onboardingStep:'CHOOSE_ZERO',highestUnlockedStep:3,inputMode:'demo'});h.controller.continueSession();
  assert.equal(h.node('#practice-board').hidden,false);assert.equal(h.controller.getState().practiceGuideStage,'practice-info');
  for(const n of [1,2,3]) h.node('progress'+n).handlers.click();
  assert.equal(h.node('progress1').dataset.progressState,'completed');assert.equal(h.node('progress2').dataset.progressState,'completed');assert.equal(h.node('progress3').dataset.progressState,'active');assert.equal(h.node('progress4').dataset.progressState,'locked');
  assert.equal(h.controller.getState().chooseZeroCompleted,false);assert(!h.values.has('play12.zero_note.midi'));
});

test('Metronome advances during Practice wait, survives gate release, Pause and Restart',async()=>{
  const {c}=make(undefined,24,true);configure(c);c.setMetronome(true);await c.play();
  assert(c.waitingForInput);const before=c.metronomeBeatCounter;
  c.audioContext.currentTime=3;c.scheduleMetronome();c.tick();
  assert(c.waitingForInput);assert(c.metronomeBeatCounter>before);
  const after=c.metronomeBeatCounter;c.acceptPracticeInput(72);assert.equal(c.metronomeBeatCounter,after);
  c.requestPause();c.restart();assert(c.metronomeInput.checked);assert.equal(c.clock.bpm,60);
  c.audioContext.currentTime=4;c.scheduleMetronome();assert(c.metronomeBeatCounter>after);
  c.setMetronome(false);const stopped=c.metronomeBeatCounter;c.audioContext.currentTime=6;c.scheduleMetronome();assert.equal(c.metronomeBeatCounter,stopped);
});
test('BPM bounds, MIDI +/- 10, invalid restores; tempo retimes clock and next metronome beat',async()=>{
  const {c}=make(undefined,24,true);c.setMetronome(true);
  c.bpmPlus.handlers.click();assert.equal(c.clock.bpm,70);c.bpmMinus.handlers.click();assert.equal(c.clock.bpm,60);
  for(const [raw,expected] of [['2',60],['999',60],['',60],['bad',60],['20',20],['300',300],['96',96]]){c.bpmInput.value=raw;c.changeBpm();assert.equal(c.clock.bpm,expected);assert.equal(c.bpmInput.value,String(expected));}
  c.bpmInput.value='60';c.changeBpm();c.clock.start(0);c.audioContext.currentTime=1;assert.equal(c.clock.position,1);
  c.bpmInput.value='120';c.changeBpm();c.audioContext.currentTime=2;assert.equal(c.clock.position,3);
  const beatTime=c.nextMetronomeBeat;c.audioContext.currentTime=beatTime-.05;c.scheduleMetronome();assert.equal(c.nextMetronomeBeat,beatTime+.5);
  assert.equal(c.metronomeAudio.pendingBeatVisuals.at(-1).when,beatTime);
  assert.equal(c.metronomeAudio.pendingBeatVisuals.at(-1).accent,false);
});
test('Tempo guidance waits for an actual tempo change',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-info',metronomeUnlocked:true,inputMode:'demo'});
 h.controller.continueSession();expire(h,6000);
 assert.equal(h.controller.getState().practiceGuideStage,'metronome-tempo');
 h.window.dispatchEvent({type:'play12:tempo-change'});
 assert.equal(h.controller.getState().practiceGuideStage,'metronome-tempo');
 h.c.setUserBpm(61);
 assert.equal(h.controller.getState().practiceGuideStage,'metronome-on');
});

test('Metronome and tempo interactions advance the instructions immediately',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-on',introducedPanels:{metronome:true},metronomeUnlocked:true,inputMode:'demo'});h.controller.continueSession();h.window.dispatchEvent({type:'play12:metronome-change',detail:{enabled:true}});assert.equal(h.node('#round-ok12').hidden,true,'event alone is insufficient');h.c.metronomeInput.checked=true;h.window.dispatchEvent({type:'play12:metronome-change',detail:{enabled:true}});expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'metronome-play');
});

test('Tempo change retimes remaining robot Note Off without a second attack or gate duration stretch',async()=>{
  const {c,scheduled}=make([['L',48,0],['R',72,0]],24,true);configure(c);await c.play();
  const initial=c.robotEvents.get('0').endsAt;assert.equal(initial,1);
  c.audioContext.currentTime=.25;c.bpmInput.value='120';c.changeBpm();
  assert.equal(c.robotEvents.get('0').endsAt,.625);assert.equal(scheduled.filter(x=>x.id==='0').length,1);
  c.audioContext.currentTime=2;c.tick();assert(c.waitingForInput);assert.equal(c.robotEvents.get('0').status,'completed');
});
test('Ordinary playback keeps sounding note and rescales its remaining duration on tempo change',()=>{
  const {c}=make(undefined,24,true);
  Object.getPrototypeOf(c.audio).scheduleNote.call(c.audio,{id:'sustain',start:0,midi:60,dynamic:'mf'},0,4,60);
  const voice=c.audio.voices.get('sustain@0');c.audioContext.currentTime=1;c.bpmInput.value='120';c.changeBpm();
  assert.equal(c.audio.voices.get('sustain@0'),voice);assert.equal(voice.endsAt,2.5);assert.equal(voice.oscillators[0].stopAt,2.525);
});
test('All workspace boards remain available when revisiting earlier steps',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'free',metronomeUnlocked:true,chooseZeroCompleted:true,highestUnlockedStep:3,inputMode:'demo'});
  h.controller.continueSession();assert.equal(h.node('#metronome-board').hidden,false);
  h.node('progress1').handlers.click();assert.equal(h.node('#metronome-board').hidden,false);assert.equal(h.node('#practice-board').hidden,false);
  h.node('progress2').handlers.click();assert.equal(h.node('#metronome-board').hidden,false);assert.equal(h.node('#practice-board').hidden,false);assert.equal(h.node('#onboarding-choose-zero').hidden,false);
  h.node('progress3').handlers.click();assert.equal(h.node('#metronome-board').hidden,false);assert.equal(h.controller.getState().metronomeUnlocked,true);
});
test('Metronome timing accepts exact -150/+200 boundaries and rejects outside; later beat retries',async()=>{
  for(const [delta,accepted] of [[-.150,true],[.200,true],[-.151,false],[.201,false]]){
    const {c}=make([['R',72,1]],24,true);configure(c);c.setMetronome(true);await c.play();
    const due=c.expectedPracticeEvent.expectedAudioTime;c.audioContext.currentTime=due+delta;
    assert.equal(c.acceptPracticeInput(72),accepted,`delta ${delta}`);
  }
  const {c}=make([['R',72,0],['R',74,2]],24,true);configure(c);c.setMetronome(true);await c.play();
  const due=c.waitingForInput.expectedAudioTime;
  c.audioContext.currentTime=due+.3;assert.equal(c.acceptPracticeInput(72),false);assert(c.waitingForInput);
  c.scheduleMetronome();const phase=c.metronomePhaseTime,counter=c.metronomeBeatCounter;
  c.audioContext.currentTime=due+2+.1;assert.equal(c.acceptPracticeInput(71),false);assert.equal(c.acceptPracticeInput(72),true);
  assert.equal(c.clock.anchorAudioTime,due+2);assert.equal(c.metronomePhaseTime,phase);assert.equal(c.metronomeBeatCounter,counter);
  assert.equal(c.expectedPracticeEvent.expectedAudioTime,due+4);
});
test('Onboarding clean mode accepts correct pitch independently of BPM and metronome window',async()=>{
  for(const bpm of [40,96,180]){
    const {c}=make(undefined,24,true);configure(c);c.bpmInput.value=String(bpm);c.changeBpm();c.setMetronome(true);c.setPracticeTimingStrict(false);await c.play();
    c.audioContext.currentTime=(c.waitingForInput.expectedAudioTime||0)+3;
    assert.equal(c.acceptPracticeInput(72),true,`correct pitch remains accepted at ${bpm} BPM`);
  }
});
for (const bpm of [40, 96, 180]) for (const delay of [0, .1, .5, 1, 3]) {
  test(`Practice without metronome resumes at the gate after ${delay * 1000} ms at ${bpm} BPM`, async () => {
    const {c}=make([['R',72,1],['L',48,1],['L',50,1.125],['R',72,1.25]],24,true);
    configure(c);c.bpmInput.value=String(bpm);c.changeBpm();
    const robot=[];
    c.audio.noteOn=(key,midi,_dynamic,when,endsAt)=>{
      if(key.startsWith('robot:'))robot.push({key,midi,when,endsAt});
    };
    c.progressStartX=16;c.progressEndX=336;
    const roundPositions=[];
    c.roundBoard={root:{hidden:false},update(position){roundPositions.push(position);}};
    const frame=()=>({
      audioTime:c.audioContext.currentTime,position:c.clock.position,
      score:c.svg.style.transform,progress:c.progressHead.style.left,roundPosition:roundPositions.at(-1)
    });
    await c.play();
    const due=c.expectedPracticeEvent.expectedAudioTime;
    c.audioContext.currentTime=due;c.tick();
    const expected=c.waitingForInput;
    assert.equal(expected.start,1);
    const frozen=frame();
    c.audioContext.currentTime=due+delay;
    for(const wrong of [71,73,71]){
      c.handleNoteOn(wrong,100,'midi');c.handleNoteOff(wrong,'midi');c.tick();
      assert.equal(c.waitingForInput,expected);assert.equal(c.clock.position,1);
      assert.equal(c.svg.style.transform,frozen.score);
    }
    const before=frame();
    c.handleNoteOn(72,100,'midi');c.handleNoteOff(72,'midi');
    const immediatelyAfter=frame(), anchor=c.clock.anchorAudioTime;
    c.tick();const first=frame();
    const middleTime=due+delay+.125*60/bpm;
    c.audioContext.currentTime=middleTime;c.tick();
    const middle=frame();
    const nextTime=due+delay+.25*60/bpm;
    c.audioContext.currentTime=nextTime;c.tick();
    const next=frame();
    if(process.env.PLAY12_TIMING_TRACE)console.log(JSON.stringify({
      bpm,delay,due,midiNoteOn:before.audioTime,expectedPosition:expected.start,acceptedAt:expected.confirmedAtAudioTime,
      anchor,frozen,before,immediatelyAfter,first,middle,next,robot
    }));
    assert.equal(expected.confirmedAtAudioTime,before.audioTime);
    assert.equal(anchor,before.audioTime);
    assert.equal(immediatelyAfter.position,1);
    assert.deepEqual(first,before);
    assert(Math.abs(middle.position-1.125)<1e-8);
    assert(Math.abs(parseFloat(middle.score.slice("translateY(".length))-47.25)<1e-8);
    assert(Math.abs(parseFloat(middle.progress)-61)<1e-8);
    assert.equal(next.position,1.25);
    assert(c.waitingForInput);
    assert.deepEqual(robot.map(e=>e.midi),[48,50]);
    assert(Math.abs(robot[1].when-middleTime)<1e-8);
    assert(Math.abs(robot[1].endsAt-middleTime-60/bpm)<1e-8);
    c.handleNoteOn(72,100,'midi');assert.equal(c.waitingForInput,null);
    assert(c.practiceEvents.every(e=>e.completed));
  });
}
test('Free practice keeps the 150 ms early window and does not re-anchor a running clock',async()=>{
  for(const [lead,accepted] of [[.151,false],[.150,true],[.050,true],[0,true]]){
    const {c}=make([['R',72,1],['R',74,2]],24,true);configure(c);await c.play();
    const before=c.clock.anchorAudioTime,due=c.expectedPracticeEvent.expectedAudioTime;
    c.audioContext.currentTime=due-lead;
    assert.equal(c.waitingForInput,null);
    assert.equal(c.acceptPracticeInput(72),accepted);
    assert.equal(c.clock.anchorAudioTime,before);
    assert.equal(c.expectedPracticeEvent.start,accepted?2:1);
  }
  // An immediate gate may be entered before its scheduled audio start.
  for(const [lead,accepted] of [[.151,false],[.150,true]]){
    const {c}=make([['R',72,1],['R',74,2]],24,true);configure(c);await c.play();
    const due=c.expectedPracticeEvent.expectedAudioTime;
    c.audioContext.currentTime=due-lead;c.enterPracticeWait();
    assert.equal(c.acceptPracticeInput(72),accepted);
    assert.equal(c.clock.position,1);
    if(accepted)assert.equal(c.clock.anchorAudioTime,c.audioContext.currentTime);
    else assert(c.waitingForInput);
  }
});
test('Free practice re-anchors at the last accepted chord contact and preserves the chord spread',async()=>{
  const {c}=make([['R',72,0],['L',48,0],['R',74,1]],24,true);configure(c,true,true);await c.play();
  c.audioContext.currentTime=1;c.acceptPracticeInput(72);assert(c.waitingForInput);
  c.audioContext.currentTime=1.151;c.acceptPracticeInput(48);assert(c.waitingForInput);
  assert.equal(c.clock.position,0);
  c.audioContext.currentTime=1.25;c.acceptPracticeInput(72);assert.equal(c.waitingForInput,null);
  assert.equal(c.clock.anchorAudioTime,1.25);
  assert.equal(c.expectedPracticeEvent.expectedAudioTime,2.25);
});
test('Toggling the metronome while waiting selects the timing rule at acceptance',async()=>{
  for(const enabled of [false,true]){
    const {c}=make([['R',72,0],['R',74,2]],24,true);configure(c);c.setPracticeTimingStrict(false);
    c.setMetronome(!enabled);await c.play();
    c.audioContext.currentTime=1;c.setMetronome(enabled);
    const due=c.waitingForInput.expectedAudioTime;
    c.audioContext.currentTime=Math.max(due,1)+.5;c.acceptPracticeInput(72);
    assert.equal(c.clock.anchorAudioTime,enabled?due:c.audioContext.currentTime);
    assert.equal(c.expectedPracticeEvent.expectedAudioTime,c.clock.anchorAudioTime+2);
  }
});
test('Lenient metronome timing preserves canonical transport and robot grid across BPM and Pre-count',async()=>{
  for(const bpm of [60,96,136])for(const precount of [false,true]){
    const {c,scheduled}=make([['R',72,0],['L',48,1],['R',74,2],['L',50,3],['R',76,4],['L',52,5]],24,true);
    configure(c);c.setPracticeTimingStrict(false);c.bpmInput.value=String(bpm);c.changeBpm();c.setMetronome(true);c.countInInput.checked=precount;
    await c.play();
    if(precount){c.audioContext.currentTime=c.countIn.endsAt;c.tick();}
    const beat=60/bpm,origin=c.expectedPracticeEvent.expectedAudioTime;
    const phase=c.metronomePhaseTime;
    for(const [pitch,start,offset] of [[72,0,.3],[74,2,.8],[76,4,-.35]]){
      const expected=c.expectedPracticeEvent,due=origin+start*beat;
      assert.equal(expected.start,start);assert(Math.abs(expected.expectedAudioTime-due)<1e-8);
      c.audioContext.currentTime=due+offset;
      if(offset<0)c.enterPracticeWait(expected);else c.tick();
      assert.equal(c.acceptPracticeInput(pitch),true);
      assert(Math.abs(c.clock.quarterToAudioTime(start)-due)<1e-8,`${bpm}/${precount} offset ${offset}`);
      assert(Math.abs(c.clock.quarterToAudioTime(start+1)-(due+beat))<1e-8);
      assert.equal(c.metronomePhaseTime,phase);
    }
    for(const robot of scheduled.filter(event=>event.hand==='L'&&Number.isFinite(event.when)))assert(Math.abs(robot.when-(origin+robot.start*beat))<1e-8,`robot ${robot.start} stays on canonical grid`);
  }
});
test('Semantic command pipeline uses Round Board navigation and actual transport buttons',async()=>{
  const {c}=make(undefined,24,true);const navigation=[];
  c.roundBoard={root:{hidden:false,querySelector(){return {disabled:false};}},navigate:direction=>navigation.push(direction),update(){}};
  assert.equal(c.runCommand('next-round'),true);assert.equal(c.runCommand('previous-round'),true);assert.deepEqual(navigation,[1,-1]);
  assert.equal(c.runCommand('play'),true);await new Promise(resolve=>setImmediate(resolve));assert(c.clock.running);
  assert.equal(c.runCommand('play'),false,'disabled Play command matches disabled UI button');
  assert.equal(c.runCommand('pause'),true);assert(c.pauseTarget!=null);
  assert.equal(c.runCommand('restart'),true);assert.equal(c.clock.position,0);assert.equal(c.pauseTarget,null);
});
test('A learner-empty Round completes only when its end is traversed',()=>{
  const {c,window}=make([['L',48,0]],24,true);c.rounds=[{start:0,end:4,beatQuarters:1,beats:4,measureQuarters:4}];configure(c,false,true);
  const events=[];window.dispatchEvent=event=>{if(event.type==='play12:practice-event-complete')events.push(event.detail);};
  c.completeEmptyPracticeRounds(0,3.99);assert.equal(events.length,0);
  c.completeEmptyPracticeRounds(3.99,4);assert.equal(events.length,1);assert.equal(JSON.stringify(events[0]),JSON.stringify({position:4,round:1,roundComplete:true,expectedCount:0,emptyRound:true,source:'system'}));
  c.completeEmptyPracticeRounds(0,4);assert.equal(events.length,1,'empty Round completion is emitted once per attempt');
});
test('Learner-empty Round completes at its natural boundary with Pre-count ON or OFF',async()=>{
  for(const precount of [false,true]){
    const {c,window}=make([['L',48,0]],24,true);c.rounds=[{start:0,end:4,beatQuarters:1,beats:4,measureQuarters:4,measureStart:0}];configure(c,false,true);c.countInInput.checked=precount;
    const events=[];window.dispatchEvent=event=>{if(event.type==='play12:practice-event-complete')events.push(event.detail);};await c.play();
    if(precount){assert.equal(events.length,0);c.audioContext.currentTime=c.countIn.endsAt;c.tick();}
    c.audioContext.currentTime=c.clock.quarterToAudioTime(4);c.tick();assert.equal(events.filter(event=>event.emptyRound).length,1,`precount=${precount}`);
  }
});
test('Rhythmic chords require same timing window and independent 150ms spread',async()=>{
  const {c}=make([['R',72,0],['L',48,0]],24,true);configure(c,true,true);c.setMetronome(true);await c.play();
  const due=c.waitingForInput.expectedAudioTime;
  c.audioContext.currentTime=due-.1;assert.equal(c.acceptPracticeInput(72),true);
  c.audioContext.currentTime=due+.1;assert.equal(c.acceptPracticeInput(48),true);assert(c.waitingForInput,'200ms spread must not complete');
  c.audioContext.currentTime=due+.11;c.acceptPracticeInput(72);assert.equal(c.waitingForInput,null);
  c.restart();await c.play();const next=c.waitingForInput.expectedAudioTime;
  c.audioContext.currentTime=next+.19;c.acceptPracticeInput(72);
  c.audioContext.currentTime=next+.21;assert.equal(c.acceptPracticeInput(48),false);assert.equal(c.waitingForInput.matchedPitches.size,0);
  c.audioContext.currentTime=next+1;c.acceptPracticeInput(48);assert(c.waitingForInput);
  c.audioContext.currentTime=next+1+.15;c.acceptPracticeInput(72);assert.equal(c.waitingForInput,null);
});
test('Restart drops stale rhythm window and partial chord; tempo preserves beat phase spacing',async()=>{
  const {c}=make([['R',72,0],['L',48,0]],24,true);configure(c,true,true);c.setMetronome(true);await c.play();
  const old=c.waitingForInput;c.audioContext.currentTime=old.expectedAudioTime;c.acceptPracticeInput(72);
  c.audioContext.currentTime+=.3;c.restart();assert.equal(old.matchedPitches.size,0);assert.equal(old.expectedAudioTime,null);
  await c.play();assert(c.waitingForInput.expectedAudioTime>c.audioContext.currentTime);
  c.bpmInput.value='120';c.changeBpm();assert.equal(c.clock.bpm,120);
  const due=c.waitingForInput.expectedAudioTime;c.audioContext.currentTime=due+.25;assert.equal(c.acceptPracticeInput(72),false);
  c.audioContext.currentTime=due+.5;c.acceptPracticeInput(72);c.acceptPracticeInput(48);assert.equal(c.waitingForInput,null);
});
test('Ordinary playback and Practice OFF resume on existing metronome grid; click gain doubles only click',async()=>{
  const {c}=make(undefined,24,true);c.setMetronome(true);c.audioContext.currentTime=.3;await c.play();
  const phase=c.metronomePhaseTime;assert(Math.abs((c.clock.anchorAudioTime-phase)-Math.round(c.clock.anchorAudioTime-phase))<1e-8);
  assert.equal(c.metronomeAudio.metronomeGain.gain.value,1.5);assert.equal(c.audio.master.gain.value,.18);
  configure(c);c.audioContext.currentTime=c.expectedPracticeEvent.expectedAudioTime;c.enterPracticeWait();
  c.audioContext.currentTime+=.3;c.setPracticeSettings({practiceModeEnabled:false});assert(c.clock.running);assert(Math.abs((c.clock.anchorAudioTime-phase)-Math.round(c.clock.anchorAudioTime-phase))<1e-8);
  // Even the loudest accented click has ample digital headroom.
  assert(.34*1.65*2*.18<1);
});

test('Overlapping windows at fast BPM still accept a valid late contact',()=>{
  const {window}=load();
  const result=window.Play12Playback.practiceBeatWindow(0,.18,172);
  assert.equal(result.accepted,true);assert.equal(result.when,0);assert.equal(result.deltaMs,180);
});

test('A fast-tempo chord retains its first valid overlapping window',async()=>{
  const {c}=make([['R',72,0],['L',48,0]],24,true);configure(c,true,true);c.bpmInput.value='172';c.changeBpm();c.setMetronome(true);await c.play();
  const due=c.waitingForInput.expectedAudioTime;c.audioContext.currentTime=due+.14;c.acceptPracticeInput(72);
  c.audioContext.currentTime=due+.20;c.acceptPracticeInput(48);assert.equal(c.waitingForInput,null);
});
test('Pre-count follows measure signature, strong start, pickup and partial measure entry',()=>{
  const {window}=load(),plan=window.Play12Playback.preCountPlan;
  const round={start:0,measureStart:0,measureQuarters:3,beatQuarters:1,implicit:false};
  assert.equal(plan(round,0).quarters,6);assert.equal(plan(round,0).beats,6);
  assert.equal(plan({...round,implicit:true},0).quarters,3);
  assert.equal(plan({...round,measureStart:-2,implicit:true},0).quarters,5);
  assert.equal(plan(round,1).quarters,4);
  assert.equal(plan({...round,measureQuarters:3,beatQuarters:.5},0).beats,12);
});
function twoRounds(c){c.rounds=[{start:0,end:4,beats:4,beatQuarters:1,measureQuarters:4,measureStart:0},{start:4,end:8,beats:4,beatQuarters:1,measureQuarters:4,measureStart:4}];c.loopStartInput.value='0';c.loopEndInput.value='0';c.loopInput.checked=true;}
test('Loop with Pre-count repeats preparation at exact boundary; OFF is continuous',async()=>{
  const {c,scheduled}=make([['R',72,0],['R',74,4]],24,true);twoRounds(c);c.setMetronome(true);c.countInInput.checked=true;await c.play();
  assert.equal(c.countIn.plan.measures,2);const first=c.countIn.endsAt;c.audioContext.currentTime=first;c.tick();assert(c.clock.running);
  assert(!scheduled.some(e=>e.start===4),'outside To never scheduled');
  c.audioContext.currentTime=first+4.02;c.tick();assert(c.countIn);assert.equal(c.countIn.startedAt,first+4);assert.equal(c.loopWrapCount,1);
  assert.equal(c.countIn.endsAt,first+12);assert(c.metronomeInput.checked);
  c.countInInput.checked=false;c.pauseImmediate(0);await c.play();const boundary=c.clock.quarterToAudioTime(4);c.audioContext.currentTime=boundary+.02;c.tick();assert.equal(c.countIn,null);assert.equal(c.clock.anchorQuarter,0);assert.equal(c.clock.anchorAudioTime,boundary);
});
test('Practice loop excludes outside robot notes and prepares fresh unresolved events each repeat',async()=>{
  const {c,scheduled}=make([['R',72,0],['L',48,0],['L',50,4]],24,true);twoRounds(c);configure(c);c.setMetronome(true);await c.play();
  c.audioContext.currentTime=c.waitingForInput.expectedAudioTime;c.acceptPracticeInput(72);c.audioContext.currentTime=c.clock.quarterToAudioTime(4);c.tick();
  assert.equal(c.expectedPracticeEvent.start,0);assert.equal(c.expectedPracticeEvent.completed,false);assert(!scheduled.some(e=>e.midi===50));
  assert.equal(c.expectedPracticeEvent.matchedPitches.size,0);
});
test('Free practice preserves the selected loop and tempo through delayed left-hand contacts',async()=>{
  for(const precount of [false,true]){
    const {c,scheduled}=make([['R',72,0],['L',48,4],['R',74,4.125],['L',50,4.25]],24,true);
    twoRounds(c);configure(c,true,false);c.loopStartInput.value='1';c.loopEndInput.value='1';
    c.countInInput.checked=precount;
    await c.play();
    if(precount){c.audioContext.currentTime=c.countIn.endsAt;c.tick();}
    assert.equal(c.waitingForInput.start,4);
    c.audioContext.currentTime+=1;
    c.bpmInput.value='120';c.changeBpm();
    const acceptedAt=c.audioContext.currentTime;
    assert.equal(c.acceptPracticeInput(48),true);
    assert.equal(c.clock.anchorAudioTime,acceptedAt);
    assert.equal(c.clock.position,4);
    const nextDue=c.expectedPracticeEvent.expectedAudioTime;
    assert.equal(nextDue,acceptedAt+.125);
    c.audioContext.currentTime=acceptedAt+.0625;c.tick();
    assert(scheduled.some(event=>event.midi===74));
    c.audioContext.currentTime=nextDue+.5;c.tick();assert.equal(c.waitingForInput.start,4.25);
    assert.equal(c.acceptPracticeInput(50),true);
    c.audioContext.currentTime=c.clock.quarterToAudioTime(8);c.tick();
    if(precount){assert(c.countIn);c.audioContext.currentTime=c.countIn.endsAt;c.tick();}
    assert.equal(c.waitingForInput.start,4);
    assert.equal(c.waitingForInput.completed,false);
    assert.equal(c.clock.bpm,120);
    assert.equal(scheduled.filter(event=>event.midi===74).length,1);
    assert(!scheduled.some(event=>event.midi===72));
  }
});
test('Restart returns to From and begins clean pre-count while retaining tempo/settings',async()=>{
  const {c}=make([['R',72,4]],24,true);twoRounds(c);c.loopStartInput.value='1';c.loopEndInput.value='1';configure(c);c.setMetronome(true);c.countInInput.checked=true;c.restart();await new Promise(r=>setImmediate(r));
  assert.equal(c.countIn.selected,4);assert.equal(c.countIn.plan.measures,2);assert.equal(c.clock.bpm,60);assert(c.metronomeInput.checked);assert.equal(c.expectedPracticeEvent.start,4);
});
test('A single Round & Loop preview leaves the real range unchanged and requires the learner to set it',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-info',roundUnlocked:true,metronomeUnlocked:true,highestUnlockedStep:5,inputMode:'demo'});
  h.c.rounds=Array.from({length:8},(_,i)=>({start:i,end:i+1}));
  h.c.loopStartInput.value='1';h.c.loopEndInput.value='3';
  h.controller.continueSession();
  assert.deepEqual(h.c.roundBoard.lessonRange,[3,6]);
  assert.equal(h.c.roundBoard.controlState().from,2);
  assert.equal(h.c.roundBoard.controlState().to,4);
  const action=(detail)=>h.window.dispatchEvent({type:'play12:round-control',detail});
  action({action:'range',loop:true,from:3,to:6});
  assert.equal(h.controller.getState().practiceGuideStage,'round-info');
  expire(h,6000);
  assert.equal(h.controller.getState().practiceGuideStage,'round-setup');
  assert.equal(h.c.roundBoard.lessonRange,null);
  assert.equal(h.c.roundBoard.controlState().from,2);
  assert.equal(h.c.roundBoard.controlState().to,4);
  assert.equal(h.c.roundBoard.controlState().loop,false);
  action({action:'range',loop:true,from:3,to:5});
  assert.equal(h.controller.getState().practiceGuideStage,'round-setup');
  h.c.loopInput.checked=true;h.c.loopStartInput.value='2';h.c.loopEndInput.value='5';
  action({action:'range',loop:true,from:3,to:6});
  assert.equal(h.controller.getState().practiceGuideStage,'round-practice');
  assert.equal(h.c.countInInput.checked,false);
  assert.equal(h.c.clock.position,2);
});
test('Function transport commands follow button availability through Pre-count, Pause and Restart',async()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-practice',roundUnlocked:true,metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,highestUnlockedStep:5,inputMode:'midi'});
  h.c.loopInput.checked=true;h.c.loopStartInput.value='1';h.c.loopEndInput.value='3';h.c.countInInput.checked=true;h.controller.continueSession();
  assert.equal(h.root.dataset.playbackShortcutsEnabled,'true');assert.equal(h.c.runCommand('play'),true);await new Promise(resolve=>setImmediate(resolve));assert(h.c.countIn);
  assert.equal(h.c.runCommand('play'),false);assert.equal(h.c.runCommand('pause'),true);assert.equal(h.c.countIn,null);
  assert.equal(h.c.runCommand('restart'),true);await new Promise(resolve=>setImmediate(resolve));assert(h.c.countIn,'Restart uses the same UI path and starts configured Pre-count');
});
function roundFixture(h){h.c.practiceEvents=h.c.rounds.map(r=>({start:r.start,events:[{hand:'R',midi:72}],matchedPitches:new Set(),candidateStartedAt:null,completed:false}));}
function creditRound(h,round){const r=h.c.rounds[round-1],notes=h.c.practiceEvents.filter(e=>e.start>=r.start&&e.start<r.end);for(const e of notes)h.window.dispatchEvent({type:'play12:practice-event-complete',detail:{round,position:e.start,roundComplete:e===notes.at(-1),expectedCount:notes.length,source:'user'}});}
test('Five failed 3–6 passes suggest slowing down without changing BPM or crediting the task',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-practice',roundUnlocked:true,
    metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,highestUnlockedStep:5,inputMode:'demo'});
  h.c.rounds=Array.from({length:8},(_,i)=>({start:i,end:i+1}));
  h.c.loopInput.checked=true;h.c.loopStartInput.value='2';h.c.loopEndInput.value='5';
  h.controller.continueSession();
  const bpm=h.c.clock.bpm;
  for(let i=0;i<5;i++){
    h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:2}});
    h.window.dispatchEvent({type:'play12:practice-wrong-input',detail:{expectedStart:2}});
    h.window.dispatchEvent({type:'play12:practice-loop-complete',detail:{practice:true,from:2,to:5}});
  }
  assert.match(h.node('#onboarding-listen-prompt').innerHTML,/Try slowing down/);
  assert.equal(h.c.clock.bpm,bpm);
  assert.equal(h.controller.getState().roundPasses,0);
  assert(!h.controller.getState().successes['round-song']);
});
test('Round training ignores Count-in, starts at music, and invalidates wrong input',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-practice',roundUnlocked:true,metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,highestUnlockedStep:5,inputMode:'demo'});
  h.c.rounds=Array.from({length:9},(_,i)=>({start:i,end:i+1,beatQuarters:1,beats:4,measureQuarters:4}));h.controller.continueSession();roundFixture(h);
  h.c.loopInput.checked=true;h.c.loopStartInput.value='2';h.c.loopEndInput.value='5';
  const emit=snapshot=>[...h.c.stateListeners].forEach(listener=>listener(snapshot));
  const event=round=>creditRound(h,round);
  const finishOk=()=>{expire(h,950);};
  assert.equal(h.node('#onboarding-listen-coach').hidden,false);
  emit({state:'count-in',position:2,running:false,ended:false});assert.equal(h.node('#onboarding-listen-coach').hidden,false);
  h.window.dispatchEvent({type:'play12:practice-event-complete',detail:{round:2,roundComplete:true,source:'robot'}});assert.deepEqual([...h.c.roundBoard.successes],[]);
  event(3);assert.deepEqual([...h.c.roundBoard.successes],[],'Count-in is not Round progress');
  h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:2,afterPreCount:true}});emit({state:'waiting_for_input',position:2,running:false,ended:false});event(3);assert.deepEqual([...h.c.roundBoard.successes],[3]);
  emit({state:'waiting_for_input',position:3,running:false,ended:false});assert.deepEqual([...h.c.roundBoard.successes],[3],'hesitation does not reset success');
  event(4);h.window.dispatchEvent({type:'play12:practice-wrong-input',detail:{source:'user'}});assert.deepEqual([...h.c.roundBoard.successes],[]);
  event(4);event(5);event(6);assert.deepEqual([...h.c.roundBoard.successes],[],'a broken pass cannot rebuild mid-loop');
  h.window.dispatchEvent({type:'play12:practice-loop-complete',detail:{practice:true,from:2,to:5}});assert.equal(h.controller.getState().practiceGuideStage,'round-practice');
  emit({state:'count-in',position:2,running:false,ended:false});event(3);assert.deepEqual([...h.c.roundBoard.successes],[]);
  h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:2,afterPreCount:true}});emit({state:'playing',position:2,running:true,ended:false});event(3);event(4);event(5);event(6);assert.deepEqual([...h.c.roundBoard.successes],[3,4,5,6]);
  assert.equal(h.controller.getState().roundPasses,1);assert.equal(h.node('#round-ok12').hidden,false);
  const okTimers=[...h.timers.values()].filter(value=>value.delay===950);assert.equal(okTimers.length,1,'the visible full chain creates OK12 without waiting for a hidden loop event');
  h.window.dispatchEvent({type:'play12:practice-loop-complete',detail:{practice:true,from:2,to:5}});assert.equal([...h.timers.values()].filter(value=>value.delay===950).length,1,'loop boundary cannot duplicate OK12');
  finishOk();
  assert.equal(h.controller.getState().practiceGuideStage,'final-instruction');assert(h.node('progress6').classList.contains('is-active'));
});
test('Clean Round 3–6 acceptance is identical for Pre-count and Metronome ON/OFF',()=>{
  for(const metronome of [false,true])for(const precount of [false,true]){
    const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-practice',roundUnlocked:true,metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,highestUnlockedStep:5,inputMode:'demo'});
    h.c.rounds=Array.from({length:9},(_,i)=>({start:i,end:i+1,beatQuarters:1,beats:4,measureQuarters:4}));h.c.metronomeInput.checked=metronome;h.c.countInInput.checked=precount;h.controller.continueSession();roundFixture(h);
    h.c.loopInput.checked=true;h.c.loopStartInput.value='2';h.c.loopEndInput.value='5';
  const emit=snapshot=>[...h.c.stateListeners].forEach(listener=>listener(snapshot));
    const event=round=>creditRound(h,round);
    if(precount){emit({state:'count-in',position:2,running:false,ended:false});event(3);assert.deepEqual([...h.c.roundBoard.successes],[]);}
    h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:2,afterPreCount:precount}});emit({state:'waiting_for_input',position:2,running:false,ended:false});event(3);event(4);event(5);event(6);
    assert.deepEqual([...h.c.roundBoard.successes],[3,4,5,6],`metronome=${metronome} precount=${precount}`);
    assert.equal(h.controller.getState().roundPasses,1);assert.equal([...h.timers.values()].filter(value=>value.delay===950).length,1);
  }
});
test('Progress audio ascends per Round, adds ovation only for full-song final third, and resets silently',()=>{
  const loop=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-practice',roundUnlocked:true,metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,highestUnlockedStep:5,inputMode:'demo'});
  loop.c.rounds=Array.from({length:9},(_,i)=>({start:i,end:i+1,beatQuarters:1,beats:4,measureQuarters:4}));loop.controller.continueSession();roundFixture(loop);
  let loopBuffers=0;loop.c.audioContext.createBuffer=(...args)=>{loopBuffers++;return AudioContext.prototype.createBuffer.call(loop.c.audioContext,...args);};
  loop.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:1}});
  for(const round of [2,3,4])creditRound(loop,round);
  assert.equal(loopBuffers,0,'short Loop task never adds applause');

  const full=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'final-practice',roundUnlocked:true,metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,highestUnlockedStep:6,inputMode:'demo'});full.controller.continueSession();roundFixture(full);
  let oscillators=0,buffers=0;const peaks=[],originalOscillator=full.c.audioContext.createOscillator.bind(full.c.audioContext),originalBuffer=full.c.audioContext.createBuffer.bind(full.c.audioContext),originalGain=full.c.audioContext.createGain.bind(full.c.audioContext);
  full.c.audioContext.createOscillator=()=>{oscillators++;return originalOscillator();};full.c.audioContext.createBuffer=(...args)=>{buffers++;return originalBuffer(...args);};full.c.audioContext.createGain=()=>{const gain=originalGain(),ramp=gain.gain.exponentialRampToValueAtTime;gain.gain.exponentialRampToValueAtTime=(value,time)=>{peaks.push(value);return ramp.call(gain.gain,value,time);};return gain;};
  full.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:0}});
  for(let round=1;round<=5;round++)creditRound(full,round);
  assert.equal(buffers,0);creditRound(full,6);assert.equal(buffers,1);assert(oscillators>=13);assert(Math.max(...peaks)<.03,'motif and applause gains retain ample headroom');
  full.window.dispatchEvent({type:'play12:practice-wrong-input',detail:{source:'user'}});assert.deepEqual([...full.c.roundBoard.successes],[]);
  const before=buffers;creditRound(full,7);assert.equal(buffers,before,'broken attempt cannot retain escalating audio progress');
});
test('Miniature uses the same per-hand repetition detector colors as notation',()=>{
  const {window,sandbox}=load();
  for(const file of ['play12-repetitions.js','play12-round-board.js'])vm.runInContext(readFileSync(path.join(renderer,file),'utf8'),sandbox);
  const score=JSON.parse(readFileSync(path.join(__dirname,'../examples/when_the_saints_manual.play12.json'))),repetitions=window.Play12Repetitions.detect(score);
  assert.equal(score.score.parts[0].measures.length,9);
  for(const segment of repetitions.segments)for(const o of segment.occurrences)for(let n=o.measure_start;n<=o.measure_end;n++)assert.equal(window.Play12RoundBoard.ribbonFor(repetitions,segment.hand,n),segment.display_color);
});
test('Loop range keeps From strictly before To for every edit',()=>{
  const {window,sandbox}=load();vm.runInContext(readFileSync(path.join(renderer,'play12-round-board.js'),'utf8'),sandbox);
  const {normalizeRange,editRange}=window.Play12RoundBoard;
  const same=(actual,expected)=>assert.equal(JSON.stringify(actual),JSON.stringify(expected));
  same(normalizeRange(8,0,0),{from:0,to:1});
  same(editRange(8,0,1,'from',1),{from:1,to:2});
  same(editRange(8,1,2,'from',1),{from:2,to:3});
  same(editRange(8,1,5,'from',1),{from:2,to:5});
  same(editRange(8,2,5,'from',2),{from:4,to:5});
  same(editRange(8,4,5,'from',1),{from:5,to:6});
  same(editRange(8,6,7,'from',1),{from:6,to:7});
  same(editRange(8,5,6,'to',-1),{from:5,to:6});
  same(editRange(8,5,6,'to',1),{from:5,to:7});
});
test('Round timeline uses an exact 50% Playline for starts, midpoints, ends and resize',()=>{
  const {window,sandbox}=load();vm.runInContext(readFileSync(path.join(renderer,'play12-round-board.js'),'utf8'),sandbox);
  const offset=window.Play12RoundBoard.stripOffset,width=62;
  assert.equal(offset(400,0,width),200);assert.equal(offset(400,.5,width),169);assert.equal(offset(400,1,width),138);
  assert.equal(offset(600,1.5,width),207,'resize recomputes from actual timeline width');
  assert.equal(offset(400,2,width),76,'pre-count completion aligns exactly with the selected Round start');
});

test('Demo can skip playing without crediting the music',async()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'ready',inputMode:'demo',metronomeUnlocked:false,practiceModeEnabled:true,practiceLeftHandEnabled:false});
 h.controller.continueSession();await h.c.play();
 assert.equal(h.controller.getState().practiceGuideStage,'playing');
 h.node('#onboarding-skip').click();
 assert.equal(h.controller.getState().practiceGuideStage,'metronome-info');
 assert.equal(Boolean(h.controller.getState().successes['practice-song']),false);
 assert.deepEqual([...h.c.roundBoard.successes],[]);
});
test('Demo can skip metronome-playing without crediting the music',async()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-play',inputMode:'demo',metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false});
 h.controller.continueSession();await h.c.play();
 assert.equal(h.controller.getState().practiceGuideStage,'metronome-playing');
 h.node('#onboarding-skip').click();
 assert.equal(h.controller.getState().practiceGuideStage,'round-info');
 assert.equal(Boolean(h.controller.getState().successes['metronome-song']),false);
 assert.deepEqual([...h.c.roundBoard.successes],[]);
});
test('Metronome credits exactly five accepted actions, resets on wrong/pause, rejects autoplay',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-play',practiceModeEnabled:true,practiceLeftHandEnabled:false,metronomeUnlocked:true,inputMode:'demo',highestUnlockedStep:4});h.c.metronomeInput.checked=true;h.controller.continueSession();
 const start=()=>{h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:0}});for(const f of h.c.stateListeners)f({state:'waiting_for_input',position:0,running:false});};
 const note=(position,source='user')=>h.window.dispatchEvent({type:'play12:practice-event-complete',detail:{position,round:1,roundComplete:false,source}});
 start();note(0,'system');assert.equal(h.controller.getState().metronomeStreak,0);for(let i=0;i<4;i++)note(i);assert.equal(h.controller.getState().metronomeStreak,4);assert.equal(h.node('#round-ok12').hidden,true);
 h.window.dispatchEvent({type:'play12:practice-wrong-input',detail:{expectedStart:4}});assert.equal(h.controller.getState().metronomeStreak,0);note(4);assert.equal(h.controller.getState().metronomeStreak,1);h.window.dispatchEvent({type:'play12:practice-interruption',detail:{action:'pause'}});assert.equal(h.controller.getState().metronomeStreak,0);start();for(let i=0;i<5;i++)note(i);assert.equal(h.node('#round-ok12').hidden,false);assert.equal(h.controller.getState().metronomeStreak,5);expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'round-info');note(9);assert.equal(h.node('#round-ok12').hidden,true);
});

test('Final Right Hand Practice completes only after one uninterrupted full run',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'final-practice',practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,metronomeUnlocked:true,roundUnlocked:true,highestUnlockedStep:3,inputMode:'demo'});
  h.controller.continueSession();roundFixture(h);
  const emit=snapshot=>[...h.c.stateListeners].forEach(listener=>listener(snapshot));
  const round=number=>creditRound(h,number);
  const completeDelay=()=>{expire(h,520);assert.equal(h.node('#round-ok12').hidden,false);expire(h,950);};
  assert.deepEqual(h.c.roundBoard.taskRounds,[1,2,3,4,5,6,7,8,9]);
  h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:0,afterPreCount:false}});emit({state:'waiting_for_input',position:0,running:false,ended:false});
  round(1);round(2);h.window.dispatchEvent({type:'play12:practice-wrong-input',detail:{source:'user'}});assert.deepEqual([...h.c.roundBoard.successes],[]);
  for(let n=3;n<=9;n++)round(n);
  emit({state:'paused',position:8,running:false,ended:true});
  assert.equal(h.controller.getState().onboardingCompleted,false,'wrong input and mid-song continuation cannot complete');
  h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:0,afterPreCount:false}});emit({state:'waiting_for_input',position:0,running:false,ended:false});
  h.window.dispatchEvent({type:'play12:round-control',detail:{action:'navigate'}});
  emit({state:'paused',position:8,running:false,ended:true});
  assert.equal(h.controller.getState().onboardingCompleted,false,'round jump cannot complete');
  h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:0,afterPreCount:true}});emit({state:'waiting_for_input',position:0,running:false,ended:false});
  for(let n=1;n<=9;n++)round(n);assert.deepEqual([...h.c.roundBoard.successes],[1,2,3,4,5,6,7,8,9]);
  emit({state:'paused',position:8,running:false,ended:true});
  assert.equal(h.controller.getState().onboardingCompleted,false,'full-row pulse remains perceptible before completion');completeDelay();
  assert.equal(h.controller.getState().onboardingStep,'ONBOARDING_COMPLETE');
  assert.equal(h.controller.getState().onboardingCompleted,true);
  assert.equal(h.controller.getState().highestUnlockedStep,6);
  assert(h.node('progress6').classList.contains('is-complete'));
  assert.equal(h.node('#onboarding-completion').hidden,false);
  const timersAfterCompletion=h.timers.size;emit({state:'paused',position:8,running:false,ended:true});assert.equal(h.timers.size,timersAfterCompletion,'celebration fires once');
});
test('Real Practice controller end plus semantic Round success triggers completion',async()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'final-practice',practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,metronomeUnlocked:true,roundUnlocked:true,highestUnlockedStep:6,inputMode:'demo'});
  const starts=[];h.window.addEventListener('play12:musical-attempt-start',event=>starts.push(event.detail));
  h.c.rounds=[{start:0,end:8,beatQuarters:1,beats:4,measureQuarters:4}];h.controller.continueSession();await h.c.play();assert.equal(starts.length,1);assert.equal(starts[0].position,0);creditRound(h,1);assert.deepEqual([...h.c.roundBoard.successes],[1]);h.c.clock.pause(8);h.c.paint(8);
  expire(h,520);expire(h,950);
  assert.equal(h.controller.getState().onboardingCompleted,true);assert.equal(h.node('#onboarding-completion').hidden,false);
});
test('Final whole-song attempt starts only after Pre-count and can reach completion',async()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'final-practice',practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,metronomeUnlocked:true,roundUnlocked:true,highestUnlockedStep:6,inputMode:'demo'});
  h.c.rounds=[{start:0,end:8,beatQuarters:1,beats:4,measureQuarters:4,measureStart:0}];h.controller.continueSession();h.c.countInInput.checked=true;await h.c.play();
  creditRound(h,1);assert.deepEqual([...h.c.roundBoard.successes],[],'Pre-count cannot credit full-song progress');
  h.c.audioContext.currentTime=h.c.countIn.endsAt;h.c.tick();creditRound(h,1);assert.deepEqual([...h.c.roundBoard.successes],[1]);
  h.c.clock.pause(8);h.c.paint(8);expire(h,520);expire(h,950);assert.equal(h.controller.getState().onboardingCompleted,true);
});

test('Robot playback end and Skip never fake final completion',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'final-instruction',practiceModeEnabled:false,practiceLeftHandEnabled:true,practiceRightHandEnabled:true,metronomeUnlocked:true,roundUnlocked:true,highestUnlockedStep:3,inputMode:'demo'});
  h.controller.continueSession();
  h.node('#onboarding-skip').handlers.click();
  assert.equal(h.controller.getState().practiceGuideStage,'final-practice');
  assert.equal(h.controller.getState().onboardingCompleted,false);
  h.c.setPracticeSettings({practiceModeEnabled:false});
  for(const listener of h.c.stateListeners) listener({state:'playing',position:0,running:true,ended:false});
  for(const listener of h.c.stateListeners) listener({state:'paused',position:8,running:false,ended:true});
  assert.equal(h.controller.getState().onboardingCompleted,false);
});

test('Completed tutorial persists without replaying celebration on Continue',()=>{
  const saved={onboardingStarted:true,onboardingStep:'ONBOARDING_COMPLETE',onboardingCompleted:true,practiceGuideStage:'completed',practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,metronomeUnlocked:true,roundUnlocked:true,highestUnlockedStep:4,inputMode:'demo'};
  const h=onboarding(saved);h.controller.continueSession();
  assert.equal(h.root.dataset.onboardingStep,'ONBOARDING_COMPLETE');
  assert.equal(h.controller.getState().onboardingCompleted,true);
  assert.equal(h.node('#onboarding-completion').hidden,true);
  assert(h.node('progress4').classList.contains('is-complete'));
});

test('Approved reconnect, final instruction and completion copy are present in RU and EN',()=>{
  const js=readFileSync(path.join(renderer,'play12-onboarding.js'),'utf8');
  const i18n=readFileSync(path.join(renderer,'play12-i18n.js'),'utf8');
  const html=readFileSync(path.join(renderer,'playback.html'),'utf8');
  const css=readFileSync(path.join(renderer,'play12-onboarding.css'),'utf8');
  for(const text of ['Соединение с MIDI-клавиатурой потеряно','Подключи инструмент снова или продолжи играть мышью','Подключить MIDI','А теперь попробуй сыграть всю мелодию правой рукой от начала до конца','Не спеши. Если собьёшься — попробуй ещё раз','Поздравляем!','Ты прошёл обучение Play12','Теперь ты можешь тренировать свои навыки и самостоятельно разучивать любимые мелодии']) assert(i18n.includes(text));
  assert(html.includes('MIDI keyboard connection lost.'));assert(html.includes('Reconnect your instrument or continue playing with your mouse.'));
  assert(!html.includes('Music can be simple.'));assert(!html.includes('Pitch class ${candidateZeroPitchClass}'));assert(!html.includes('layout MIDI'));
  assert(js.includes("You've completed the Play12 tutorial."));assert(js.includes('Now you can practise your skills and learn your favourite melodies on your own.'));
  assert(css.includes('left: var(--mvp-note-field-center-x'));assert(css.includes('background: #fff'));
});

test('Runtime pre-count clones the actual Round grid and uses a drumstick icon',()=>{
  const {window,sandbox}=load();
  class Node{constructor(tag){this.tag=tag;this.attrs={};this.children=[];}setAttribute(k,v){this.attrs[k]=v;}getAttribute(k){return this.attrs[k]??null;}appendChild(n){this.children.push(n);n.parent=this;}remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}cloneNode(){const n=new Node(this.tag);n.attrs={...this.attrs};n.textContent=this.textContent;return n;}}
  sandbox.document.createElementNS=(_,tag)=>new Node(tag);vm.runInContext(readFileSync(path.join(renderer,'play12-precount-view.js'),'utf8'),sandbox);
  const svg=new Node('svg');svg.style={overflow:'hidden'};svg.viewBox={baseVal:{x:-13.25,y:-1.25,width:258.5}};const note=new Node('g');note.setAttribute('data-event-id','original');svg.appendChild(note);
  const grid=[];for(let beat=0;beat<4;beat++){
    for(let lane=0;lane<11;lane++){const n=new Node('rect');Object.assign(n.attrs,{x:String(lane*20),y:String(716+beat*32),width:'20',height:'32',class:lane===5?'play12-count-space':'play12-cell',fill:'#CEF932'});grid.push(n);}
    const n=new Node('text');Object.assign(n.attrs,{x:'116',y:String(736+beat*32),class:'play12-count play12-count-beat'});n.textContent=['FOUR','THREE','TWO','ONE'][beat];grid.push(n);
  }
  for(const x of [0,132]){const n=new Node('rect');Object.assign(n.attrs,{x:String(x),y:'716',width:'100',height:'128',fill:'none',stroke:'#6B7280'});grid.push(n);}
  for(const n of grid)svg.appendChild(n);svg.querySelectorAll=()=>grid;const original=JSON.stringify(svg.children.map(n=>n.attrs));
  const view=window.Play12PreCountView.create({svg,selected:8,plan:{quarters:8},signature:{measureStart:8,measureQuarters:4,beatQuarters:1},stepQuarters:1,cellHeight:32,originY:1101.25,timelineOffset:0});
  const layer=svg.children.at(-1);assert.equal(layer.children.length,2);
  for(const round of layer.children){assert.equal(round.attrs.height,'128');const clones=round.children.slice(1,-2);assert.equal(clones.length,grid.length);for(let i=0;i<clones.length;i++){const actual={...clones[i].attrs},expected={...grid[i].attrs};delete actual.y;delete expected.y;assert.deepEqual(actual,expected);assert.equal(clones[i].textContent,grid[i].textContent);assert(!clones[i].attrs['data-event-id']);}assert.equal(round.children.at(-2).tag,'line');assert.equal(round.children.at(-1).tag,'line');}
  assert.equal(svg.style.overflow,'visible');view.clear();assert.equal(JSON.stringify(svg.children.map(n=>n.attrs)),original);assert.equal(svg.style.overflow,'hidden');
});
test('explicit queued Pause suggests Repeat only at the actual paused engine position; seek does not',()=>{const {c}=make(),seen=[];c.roundBoard={suggestRepeatAtPause:p=>seen.push(p),update(){},pulse(){}};c.clock.start(0,0);c.audioContext.currentTime=.2;c.requestPause();const target=c.pauseTarget;assert(Number.isFinite(target));assert.equal(seen.length,0);c.audioContext.currentTime=c.clock.quarterToAudioTime(target)+.001;c.tick();assert.deepEqual(seen,[target]);assert.equal(c.clock.running,false);c.seek(4);assert.deepEqual(seen,[target]);});
test('Practice Pause reports the actual position without proposing on unrelated immediate pauses',async()=>{const {c}=make(),seen=[];c.roundBoard={suggestRepeatAtPause:p=>seen.push(p),update(){},pulse(){}};configure(c);await c.play();c.requestPause();assert.deepEqual(seen,[c.clock.position]);c.pauseImmediate(2);assert.equal(seen.length,1);});

test('early zero OK12 occurs once after confirmation without delaying the cards instruction',()=>{
 const h=onboarding();h.controller.startNew();h.node('#onboarding-demo').handlers.click();
 assert.equal(h.node('#round-ok12').hidden,true);h.window.dispatchEvent({type:'play12:zero-ui-candidate'});assert.equal(h.node('#round-ok12').hidden,true);
 h.window.dispatchEvent({type:'play12:zero-confirmed'});assert.equal(h.node('#round-ok12').hidden,false);assert.equal(h.controller.getState().zeroSetupStage,'cards');
 const feedback=[...h.timers.entries()].find(([,t])=>t.delay===950);assert.ok(feedback);h.timers.delete(feedback[0]);feedback[1].fn();assert.equal(h.node('#round-ok12').hidden,true);
 h.window.dispatchEvent({type:'play12:zero-confirmed'});assert.equal(h.node('#round-ok12').hidden,true);
});

test('metronome early success is transient and is not replayed on repeated events',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-on',introducedPanels:{metronome:true},highestUnlockedStep:4,inputMode:'demo',metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false});h.c.metronomeInput.checked=true;h.controller.continueSession();assert.equal(h.node('#round-ok12').hidden,false);h.window.dispatchEvent({type:'play12:metronome-change',detail:{enabled:true}});assert.equal(h.node('#round-ok12').hidden,false);expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'metronome-play');h.window.dispatchEvent({type:'play12:metronome-change',detail:{enabled:true}});assert.equal(h.node('#round-ok12').hidden,true);assert(h.controller.getState().successes['metronome-on']);
});

test('legacy saved metronome success suppresses early OK12 on a lesson revisit',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-tempo',highestUnlockedStep:4,inputMode:'demo',metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false});h.controller.continueSession();
 h.node('progress4').handlers.click();h.window.dispatchEvent({type:'play12:metronome-change',detail:{enabled:true}});assert.equal(h.node('#round-ok12').hidden,true);
});

test('saved lesson does not mount TrainingZones until the visible Start/Continue decision',()=>{
 let mounts=0;const layout={mount(){mounts++;},resize(){},dispose(){},reveal(){}};
 const saved={onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-on',highestUnlockedStep:4,inputMode:'demo',metronomeUnlocked:true,chooseZeroCompleted:true,cardsSetupCompleted:true};
 const h=onboarding(saved,null,layout);assert.equal(h.root.dataset.visibleStep,'WELCOME');assert.equal(mounts,0);assert.equal(h.controller.getState().practiceGuideStage,'metronome-on');
 h.controller.continueSession();assert.equal(h.root.dataset.visibleStep,'TRY_IT_YOURSELF');assert.equal(mounts,1);
});

test('Restored Practice and right hand satisfy setup after the explanation, without musical credit',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'practice-info',inputMode:'demo',practiceModeEnabled:true,practiceLeftHandEnabled:false});
 h.controller.continueSession();
 assert(!h.controller.getState().successes['practice-enable']);
 expire(h,6000);expire(h,950);expire(h,950);
 assert.equal(h.controller.getState().practiceGuideStage,'ready');
 assert(h.controller.getState().successes['practice-enable']);
 assert(h.controller.getState().successes['practice-hand']);
 assert(!h.controller.getState().successes['practice-song']);
});
test('credited actual states advance after reload without another OK12 or toggle',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'enable',introducedPanels:{practice:true},successes:{'practice-enable':true,'practice-hand':true},highestUnlockedStep:3,inputMode:'demo',practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true});h.controller.continueSession();assert.equal(h.controller.getState().practiceGuideStage,'ready');assert.equal(h.node('#round-ok12').hidden,true);assert.equal(h.timers.size,0);
});
test('Saved progress in the retired round instructions resumes at the single demonstration',()=>{
  for(const practiceGuideStage of ['round-go4','round-loop','round-precount']){
    const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage,highestUnlockedStep:5,inputMode:'demo',metronomeUnlocked:true,roundUnlocked:true});
    h.controller.continueSession();
    assert.equal(h.controller.getState().practiceGuideStage,'round-info');
    assert.deepEqual(h.c.roundBoard.lessonRange,[3,6]);
  }
});
test('first user Play intent rewards actual start only; programmatic playback and repeat events do not',async()=>{
 const h=onboarding();h.controller.startNew();h.node('#onboarding-demo').handlers.click();await h.c.play();assert(!h.controller.getState().successes['listen-play']);h.c.pauseImmediate(0);
 for(const fn of h.documentListeners.keydown||[])fn({isTrusted:true,type:'keydown',code:'KeyP',target:{closest:()=>null}});await h.c.play();assert(h.controller.getState().successes['listen-play']);expire(h,950);h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:0}});assert.equal(h.node('#round-ok12').hidden,true);
});
test('fast navigation cancels pending feedback callback rather than advancing a different lesson',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'enable',introducedPanels:{practice:true},highestUnlockedStep:4,inputMode:'demo',practiceModeEnabled:false});h.controller.continueSession();h.node('progress3').handlers.click();h.node('#practice-board-mode').handlers.click();assert(h.controller.getState().successes['practice-enable']);h.node('progress1').handlers.click();assert.equal(h.controller.getState().onboardingStep,'LISTEN_AND_CONTROL');assert.equal([...h.timers.values()].filter(t=>t.delay===950).length,0);
});

test('Dismiss does not skip the hand task while Practice success feedback plays',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'enable',introducedPanels:{practice:true},inputMode:'demo'});
 h.controller.continueSession();h.node('#practice-board-mode').handlers.click();
 h.node('#onboarding-skip').handlers.click();expire(h,950);
 assert.equal(h.controller.getState().practiceGuideStage,'hand');
});
test('explicit legacy metronome feedback migrates without a repeated OK12',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-on',metronomeSuccessFeedback:true,introducedPanels:{metronome:true},metronomeUnlocked:true,highestUnlockedStep:4,inputMode:'demo'});h.c.metronomeInput.checked=true;h.controller.continueSession();assert(h.controller.getState().successes['metronome-on']);assert.equal(h.node('#round-ok12').hidden,true);assert.equal(h.controller.getState().practiceGuideStage,'metronome-play');
});

test('Start over resets Tutorial hand and Practice settings and preserves Main and MIDI keys',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'playing',inputMode:'midi',midiVerified:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true});for(const k of ['play12.midi-calibration.v1','play12.zero_note.midi','play12.tempo.v1:test'])h.values.set(k,'preserved');h.controller.startNew();const s=h.controller.getState();assert.equal(s.practiceLeftHandEnabled,true);assert.equal(s.practiceRightHandEnabled,true);assert.equal(s.practiceModeEnabled,false);assert.equal(s.playLearned,false);assert.equal(s.roundPasses,0);for(const k of ['play12.midi-calibration.v1','play12.zero_note.midi','play12.tempo.v1:test'])assert.equal(h.values.get(k),'preserved');
});
test('Visual round success requires all actual selected-hand actions, not a partial round',async()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'playing',inputMode:'demo',highestUnlockedStep:3,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true});h.c.rounds=[{start:0,end:8,beatQuarters:1,beats:4,measureQuarters:4}];h.controller.continueSession();await h.c.play();h.c.acceptPracticeInput(72);assert.deepEqual([...h.c.roundBoard.successes],[]);h.c.audioContext.currentTime=2;h.c.tick();h.c.acceptPracticeInput(74);assert.deepEqual([...h.c.roundBoard.successes],[1]);h.node('#practice-board-mode').handlers.click();assert.deepEqual([...h.c.roundBoard.successes],[]);
});
test('Timing-rejected input resets the metronome series without counting it',()=>{
 const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'metronome-play',metronomeUnlocked:true,inputMode:'demo',highestUnlockedStep:4,practiceModeEnabled:true,practiceLeftHandEnabled:false});h.c.metronomeInput.checked=true;h.controller.continueSession();h.window.dispatchEvent({type:'play12:musical-attempt-start',detail:{position:0}});for(const f of h.c.stateListeners)f({state:'waiting_for_input',position:0,running:false});for(let i=0;i<4;i++)h.window.dispatchEvent({type:'play12:practice-event-complete',detail:{position:i,source:'user'}});assert.equal(h.controller.getState().metronomeStreak,4);h.window.dispatchEvent({type:'play12:practice-input-rejected',detail:{reason:'outside-window',source:'user'}});assert.equal(h.controller.getState().metronomeStreak,0);assert.equal(h.node('#round-ok12').hidden,true);
});
test('The fifth completed failed loop suggests a lower BPM; pauses and individual errors do not count',()=>{
  const h=onboarding({onboardingStep:'TRY_IT_YOURSELF',practiceGuideStage:'round-practice',roundUnlocked:true,metronomeUnlocked:true,practiceModeEnabled:true,practiceLeftHandEnabled:false,practiceRightHandEnabled:true,highestUnlockedStep:5,inputMode:'demo'});
  h.c.rounds=Array.from({length:8},(_,i)=>({start:i,end:i+1,beatQuarters:1,beats:4,measureQuarters:4}));
  h.c.loopInput.checked=true;h.c.loopStartInput.value='2';h.c.loopEndInput.value='5';
  h.controller.continueSession();roundFixture(h);
  const event=(type,detail)=>h.window.dispatchEvent({type,detail});
  const start=()=>event('play12:musical-attempt-start',{position:2});
  const wrong=()=>event('play12:practice-wrong-input',{source:'user',expectedStart:2});
  const end=()=>event('play12:practice-loop-complete',{practice:true,from:2,to:5});
  const bpm=h.c.clock.bpm;
  start();wrong();event('play12:practice-interruption',{action:'pause'});end();
  for(let i=0;i<5;i++){
    start();wrong();wrong();
    assert.doesNotMatch(h.node('#onboarding-listen-prompt').innerHTML,/Try slowing down/);
    end();
  }
  assert.match(h.node('#onboarding-listen-prompt').innerHTML,/Try slowing down/);
  assert.equal(h.c.clock.bpm,bpm);
  expire(h,6000);
  start();wrong();end();
  assert(h.node('#onboarding-listen-coach').hidden || !/Try slowing down/.test(h.node('#onboarding-listen-prompt').innerHTML));
  start();for(const round of [3,4,5,6])creditRound(h,round);
  assert.equal(h.controller.getState().roundPasses,1);
  expire(h,950);assert.equal(h.controller.getState().practiceGuideStage,'final-instruction');
});

test('Card instruction waits for asynchronous Piano View geometry without changing the verification stage',()=>{
 const h=onboarding({onboardingStep:'CHOOSE_ZERO',onboardingStarted:true,inputMode:'demo',zeroSetupStage:'cards',listenFragmentCompleted:true,playLearned:true,pauseLearned:true});
 const frames=new Map();let id=0;h.window.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};h.window.cancelAnimationFrame=i=>frames.delete(i);
 h.pianoView.keys=new Map();h.pianoView.midiForCard=()=>h.pianoView.keys.size?49:null;h.controller.continueSession();h.node('#cards-ready').handlers.click();
 assert.equal(h.controller.getState().zeroSetupStage,'verify-yellow');assert.equal(frames.size,1);
 h.pianoView.keys.set(49,{});const [ticket,fn]=[...frames][0];frames.delete(ticket);fn();
 assert.equal(h.controller.getState().zeroSetupStage,'verify-yellow');assert.equal(frames.size,0);assert.match(h.node('#onboarding-listen-coach').dataset.copy,/yellow.*1/);assert(!h.node('#onboarding-listen-coach').dataset.copy.includes('not visible'));
});

test('MIDI voices survive the next practice gate and end only on their own release', async () => {
  const {c} = make([['R',72,0],['R',74,1],['R',76,2]]);
  configure(c);
  await c.play();
  const firstKey = 'midi:piano:0:72';
  c.handleNoteOn(72, 90, 'midi', 'piano:0:72');
  await Promise.resolve();
  const first = c.audio.voices.get(firstKey);
  assert(first);
  assert.equal(c.expectedPracticeEvent.start, 1);
  c.audioContext.currentTime = 1;
  c.tick();
  assert.equal(c.waitingForInput.start, 1);
  assert.equal(first.oscillators[0].stopAt, undefined, 'next gate must not stop held MIDI');
  c.handleNoteOn(74, 90, 'midi', 'piano:0:74');
  await Promise.resolve();
  const second = c.audio.voices.get('midi:piano:0:74');
  c.handleNoteOff(72, 'midi', 'piano:0:72');
  assert.equal(first.oscillators[0].stopAt, 1.035);
  assert.equal(second.oscillators[0].stopAt, undefined);
  c.handleNoteOff(74, 'midi', 'piano:0:74');
  assert.equal(c.inputNotes.size, 0);
  assert.equal(c.audio.voices.size, 0);
  for (const voice of [first, second]) for (const oscillator of voice.oscillators) oscillator.finish();
  assert.equal(c.audio.sources.size, 0);
});

test('transport stops leave MIDI release tails and repeated notes independent', async () => {
  const {c} = make();
  const token = 'piano:0:72';
  const key = 'midi:' + token;
  c.handleNoteOn(72, 80, 'midi', token);
  await Promise.resolve();
  const first = c.audio.voices.get(key);
  c.audioContext.currentTime = .02;
  c.handleNoteOn(72, 90, 'midi', token);
  await Promise.resolve();
  const second = c.audio.voices.get(key);
  assert.notEqual(first, second);
  c.audio.scheduleStopAt(.03);
  c.restart();
  assert.equal(first.oscillators[0].stopAt, .02 + .035);
  assert.equal(second.oscillators[0].stopAt, undefined);
  c.handleNoteOff(72, 'midi', token);
  assert.equal(second.oscillators[0].stopAt, .02 + .035);
});

test('painting a stable frame avoids writing hundreds of unchanged note groups', () => {
  const {c} = make(Array.from({length:500}, (_, i) => ['R', 72, i]));
  let writes = 0;
  for (const event of c.events) {
    event.group.classList.toggle = () => { writes++; };
    event.group.style = new Proxy({}, {set(target, key, value) { writes++; target[key] = value; return true; }});
  }
  c.paint(0);
  assert.equal(writes, 0);
  c.clock.start(0);
  c.paint(.5);
  assert.equal(c.events[0].group.dataset.noteState, 'active');
  assert.equal(writes, 3);
});

test('a failed audio activation leaves transport stopped and permits a retry', async () => {
  const {c} = make();
  c.audioContext.state = 'suspended';
  c.audioContext.resume = async () => { throw Error('requires gesture'); };
  await c.play();
  assert.equal(c.clock.running, false);
  assert.equal(c.stage.dataset.audioResumeError, 'requires gesture');
  c.audioContext.resume = async () => { c.audioContext.state = 'running'; };
  await c.play();
  assert.equal(c.clock.running, true);
  assert.equal(c.stage.dataset.audioResumeError, undefined);
});

test('a second activation retries a pending touch resume and starts the held note', async () => {
  const {c} = make();
  c.audioContext.state = 'suspended';
  let complete, calls = 0;
  c.audioContext.resume = () => {
    if (++calls === 1) return new Promise(resolve => { complete = resolve; });
    c.audioContext.state = 'running';
    complete();
    return Promise.resolve();
  };
  c.handleNoteOn(72, 100, 'mouse', 1);
  await c.unlockAudio();
  await Promise.resolve();
  assert.equal(calls, 2);
  assert(c.audio.voices.has('mouse:1'));
  c.handleNoteOff(72, 'mouse', 1);
  assert.equal(c.audio.voices.size, 0);
});

test('indexed paint preserves fades and active notes through far seeks and back', () => {
  const events = Array.from({length: 500}, (_, i) => ['R', 72, i]);
  const {c} = make(events);
  c.clock.start(0);
  c.paint(1.5);
  assert.equal(c.events[1].group.dataset.noteState, 'active');
  c.paint(490.5);
  assert.equal(c.events[1].group.style.opacity, '0.06');
  assert.equal(c.events[490].group.dataset.noteState, 'active');
  c.paint(1.5);
  assert.equal(c.events[490].group.dataset.noteState, 'upcoming');
  assert.equal(c.events[490].group.style.opacity, '1');
  assert.equal(c.events[1].group.dataset.noteState, 'active');
});

test('Practice and Loop cross detached score windows using the complete schedule', async()=>{
  const {c}=make([['R',72,0],['R',74,4]]);
  c.rounds=[
    {start:0,end:4,measureStart:0,beatQuarters:1,beats:4,measureQuarters:4},
    {start:4,end:8,measureStart:4,beatQuarters:1,beats:4,measureQuarters:4}
  ];
  const groups=c.events.map(event=>event.group);
  const getNotes=()=>groups.filter((_,index)=>index===active);
  let active=0;
  c.svg.querySelectorAll=getNotes;
  c.svg.ensureScoreWindow=position=>{
    const next=position>=4?1:0;
    if(next===active)return false;
    active=next;
    c.svg.dataset.windowShiftY=String(next*42);
    return true;
  };
  c.musicSchedule=c.events.map(({id,start,duration,hand,sourceMidi,dynamic})=>({id,start,duration,hand,sourceMidi,dynamic}));
  c.replaceSvg(c.svg);
  configure(c);
  c.loopInput.checked=true;
  c.loopStartInput.value='0';c.loopEndInput.value='1';
  await c.play();
  assert.equal(c.waitingForInput.start,0);
  assert.equal(c.events[1].group,undefined);
  assert(c.acceptPracticeInput(72));
  assert.equal(c.expectedPracticeEvent.start,4);
  c.audioContext.currentTime=4;
  c.tick();
  assert.equal(c.waitingForInput.start,4);
  assert.equal(c.events[0].group,null);
  assert.equal(c.events[1].group,groups[1]);
  assert.equal(c.acceptPracticeInput(72),false);
  assert(c.acceptPracticeInput(74));
  c.audioContext.currentTime=8;
  c.tick();
  assert.equal(c.loopWrapCount,1);
  assert.equal(c.waitingForInput.start,0);
  assert.equal(c.events[0].group,groups[0]);
});

test('the scheduled first attack of a repeated cycle stops at the Loop end', () => {
  const {c, scheduled} = make([['R', 60, 0]]);
  c.events[0].duration = 12;
  c.events[0].continuous = true;
  c.currentLoop = () => ({start: 0, end: 4});
  c.schedulePlaybackAnchor(0, 1);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].when, 1);
  assert.equal(scheduled[0].duration, 4);
});

test('integrated metronome stays armed and silent on Pause and pulses only on delivered transport beats',async()=>{
  const {c}=make(undefined,24,true);
  const states=[],pulses=[];
  c.tempoNavigator={metronome:(...args)=>states.push(args),pulse:()=>pulses.push(c.audioContext.currentTime)};
  c.setMetronome(true);
  c.audioContext.currentTime=2;
  c.scheduleMetronome();
  assert.equal(c.metronomeBeatCounter,0);
  assert.deepEqual(states.at(-1),[true,false]);
  await c.play();
  c.audioContext.currentTime=3;
  c.scheduleMetronome();
  const beat=c.metronomeAudio.pendingBeatVisuals.at(-1);
  assert(beat);
  c.audioContext.currentTime=beat.when;
  c.tick();
  assert(c.metronomeBeatCounter>0);
  assert(pulses.length>0);
  c.pauseImmediate(0);
  const beats=c.metronomeBeatCounter;
  assert.deepEqual(states.at(-1),[true,false]);
  assert.equal(c.metronomeAudio.pendingBeatVisuals.length,0);
  c.audioContext.currentTime=4;
  c.scheduleMetronome();
  assert.equal(c.metronomeBeatCounter,beats);
  assert.equal(c.metronomeInput.checked,true);
});
