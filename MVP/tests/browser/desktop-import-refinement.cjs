'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8840';
const output=process.env.PLAY12_TEST_OUTPUT_DIR||'/tmp/play12-refinement';
const xml=fs.readFileSync('MVP/tests/fixtures/piano-workspace.musicxml','utf8');
const arrangement=xml.replaceAll('<step>F</step><octave>4</octave>','<step>F</step><octave>6</octave>');
const mxl=fs.readFileSync('MVP/music/source/when-the-saints-go-marching-in.mxl');
const payload=(data,name,type='application/xml')=>({name,type,base64:Buffer.from(data).toString('base64')});

async function transfer(page,kind,file,text){
  await page.evaluate(({kind,file,text})=>{
    const data=new DataTransfer();
    if(file)data.items.add(new File([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],file.name,{type:file.type}));
    if(text)data.setData('text/plain',text);
    if(kind==='drop'){
      const upload=document.querySelector('#import-file-button');
      upload.dispatchEvent(new DragEvent('dragover',{dataTransfer:data,bubbles:true,cancelable:true}));
      if(!upload.classList.contains('is-drop-target'))throw Error('Upload does not highlight during drag');
      upload.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));
      if(upload.classList.contains('is-drop-target'))throw Error('Upload highlights after drop');
    }
    else document.activeElement.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },{kind,file,text});
}

(async()=>{
 fs.mkdirSync(output,{recursive:true});
 const b=await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,
   ...(process.env.PLAY12_TEST_PROXY?{proxy:{server:process.env.PLAY12_TEST_PROXY}}:{}),
   args:['--disable-gpu']
 });
 try{
  for(const [lang,width,height,range] of [['ru',1024,768,[60,84]],['en',1440,900,[60,84]],['ru',1920,1080,null]]){
   const p=await b.newPage({viewport:{width,height},ignoreHTTPSErrors:!!process.env.PLAY12_TEST_PROXY});
   const errors=[];
   p.on('pageerror',e=>errors.push(e.message));
   await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
   if(range)await p.addInitScript(([left,right])=>{
    const midi={id:'fixture',name:'Simulated keyboard',state:'connected'};
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({inputs:new Map([[midi.id,midi]]),addEventListener(){},removeEventListener(){}})});
    const query=navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query=d=>d.name==='midi'?Promise.resolve({state:'granted'}):query(d);
    localStorage.setItem('play12.midi-calibration.v1',JSON.stringify({inputId:midi.id,channel:1,leftMidi:left,rightMidi:right,keyCount:right-left+1,functionMidi:right,verified:true}));
   },range);
   const route=(lang==='ru'?'/ru':'')+'/MVP/import/', id=lang+'-'+width;
   const visit=async()=>{await p.goto(base+route,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>document.getElementById('file')?.disabled===false);};
   const shot=name=>p.screenshot({path:join(output,id+'-'+name+'.png')});
   const help=p.locator('.import-help-dialog');
   const centered=async locator=>{
    const rect=await locator.boundingBox();
    assert(rect&&Math.abs(rect.x+rect.width/2-width/2)<2);
    assert(Math.abs(rect.y+rect.height/2-height/2)<2);
   };
   await visit();await help.waitFor();
   assert.equal(await help.locator('a').count(),0);
   assert.equal(await help.locator('dt').count(),4);
   assert.equal(await help.locator('h2').innerText(),lang==='ru'?'Где взять ноты?':'Where to find sheet music?');
   await centered(help);
   await shot('help');
   await help.locator('button').click();
   await p.waitForFunction(()=>localStorage.getItem('play12.import.help-seen.v1')==='1');
   await visit();assert.equal(await help.isVisible(),false);
   assert.equal(await p.locator('.clipboard-import, #musicxml-text').count(),0);
   assert.equal(await p.locator('#import-file-button').innerText(),lang==='ru'?'Загрузить MusicXML / MXL':'Upload MusicXML / MXL');
   await shot('import');
   await p.locator('#import-help').click();await help.waitFor();await p.keyboard.press('Escape');
   const save=p.locator('#save');
   if(!range){
    await transfer(p,'paste',null,'plain text');
    assert.equal(await save.isVisible(),false);
    await transfer(p,'drop',payload('not XML','invalid.txt','text/plain'));
    await p.waitForFunction(()=>document.getElementById('status').textContent.length>0);
    assert.equal(await save.isVisible(),false);
    await transfer(p,'drop',payload('broken ZIP','broken.mxl'));
    await p.waitForFunction(()=>/MXL|ZIP/.test(document.getElementById('status').textContent));
    assert.equal(await save.isVisible(),false);
    await transfer(p,'drop',payload(mxl,'saints.mxl'));
    await p.locator('#part-dialog[open], #setup:not([hidden]) #save').first().waitFor();
    if(await p.locator('#part-dialog').isVisible()){
     await p.locator('#part-list input[type=radio]:enabled').first().check();
     await p.locator('#confirm-parts').click();
    }
    await save.waitFor();
    await p.locator('#back').click();
    await transfer(p,'paste',payload(xml,'fixture.xml'));
    await p.locator('#engine-source').click();
    await p.waitForFunction(()=>document.getElementById('composition-title').value==='Workspace fixture');
    const parts=xml.replace('</part-list>','<score-part id="P2"><part-name>Second piano</part-name></score-part></part-list>')
      .replace('</score-partwise>',xml.match(/<part id="P1">.*<\/part>/s)[0].replace('id="P1"','id="P2"')+'</score-partwise>');
    await p.locator('#back').click();
    await transfer(p,'drop',payload(parts,'parts.musicxml'));
    await p.locator('#part-dialog[open]').waitFor();
    await p.locator('#part-list input[type=radio]:enabled').first().check();
    await p.locator('#confirm-parts').click();
    await p.locator('#engine-source').click();await save.waitFor();
    await p.locator('#back').click();
    await p.locator('#file').setInputFiles('MVP/tests/fixtures/piano-workspace.musicxml');
    await p.locator('#engine-source').click();
    await save.click();await p.waitForFunction(()=>window.play12MainController?.document);
    assert.equal(await p.locator('.main-range-dialog[open]').count(),0);
    assert.deepEqual(errors,[]);
    console.log(id,'file picker, MXL, multipart, errors and clipboard file passed');
    await p.close();continue;
   }
   if(lang==='ru')await transfer(p,'drop',payload(arrangement.replace('<mf />','<pp />'),'arrangement.musicxml'));
   else await transfer(p,'paste',null,arrangement.replace('<mf />','<ff />'));
   await p.locator('#file-source').click();await save.click();
   await p.waitForFunction(()=>window.play12MainController?.document);
   const choices=p.locator('dialog[aria-labelledby="midi-range-title"]');
   await choices.waitFor();
   await centered(choices);
   assert.equal(await p.evaluate(()=>document.activeElement.id),'midi-range-title');
   const auto=choices.locator('[data-mode="auto"]'), exclude=choices.locator('[data-mode="exclude"]');
   const rects=await Promise.all([auto.boundingBox(),exclude.boundingBox()]);
   assert.equal(rects[0].x,rects[1].x);
   assert.equal(rects[0].width,rects[1].width);
   assert.equal(rects[0].height,rects[1].height);
   assert.equal(await auto.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(206, 249, 50)');
   await p.mouse.move(0,0);
   await p.waitForFunction(()=>getComputedStyle(document.querySelector('.main-range-dialog [data-mode=exclude]')).backgroundColor==='rgba(0, 0, 0, 0)');
   await choices.screenshot({path:join(output,id+'-keyboard-range.png')});
   const snapshot=()=>p.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#play12-score g[data-event-id]')].map(g=>{
     const box=g.querySelector('rect'),text=g.querySelector('text');
     const take=(node,attrs)=>attrs.map(a=>node.getAttribute(a));
     return [g.dataset.eventId,{midi:+g.dataset.midi,hand:g.dataset.hand,finger:g.dataset.finger,
       auto:g.dataset.automaticPlayback,geometry:take(box,['x','y','width','height','fill','fill-opacity']),
       stroke:box.getAttribute('stroke'),dash:box.getAttribute('stroke-dasharray'),text:getComputedStyle(text).fill}];
   })));
   await p.waitForTimeout(300);
   const frame=await p.evaluate(()=>['.mvp-site-header','.main-layout','.main-footer'].map(selector=>document.querySelector(selector).getBoundingClientRect().height));
   for(const [index,ratio] of [.07,.74,.19].entries())assert(Math.abs(frame[index]-height*ratio)<1);
   const original=await snapshot();
   assert.equal(await p.locator('.main-library-card details').count(),0);
   await choices.locator('[data-mode="auto"]').click();
   const info=p.locator('dialog[aria-labelledby="midi-auto-title"]');
   await info.waitFor();assert.equal(await choices.isVisible(),false);
   assert.equal(await info.locator('span').evaluate(s=>getComputedStyle(s).color),'rgb(77, 126, 168)');
   assert.equal(await info.locator('button').innerText(),lang==='ru'?'Понятно':'Got it');
   await centered(info);
   await shot('automatic-info');
   await info.locator('button').click();
   assert.equal(await p.evaluate(()=>play12Playback.clock.running),false);
   await p.waitForTimeout(300);
   const derived=await snapshot();
   const hands=new Set(),lengths=new Set(),colors=new Set();
   for(const [eventId,now] of Object.entries(derived)){
    const old=original[eventId];
    if(!old)continue;
    if(old.midi<60||old.midi>84){
     assert.equal(now.auto,'true');assert.equal(now.stroke,'#4D7EA8');assert.equal(now.text,'rgb(77, 126, 168)');
     assert.equal(now.dash,null);assert.notEqual(now.finger,'');assert.equal(now.finger,old.finger);
     assert.deepEqual(now.geometry,old.geometry);
     hands.add(now.hand);lengths.add(now.geometry[3]);colors.add(now.geometry[4]);
    }else assert.deepEqual(now,old);
   }
   assert.equal(hands.size,2);assert(lengths.size>=2);assert(colors.size>=2);
   await shot('score-and-library');
   await p.reload();await p.waitForFunction(()=>window.play12MainController?.performanceChoice?.mode==='auto');
   assert.equal(await info.isVisible(),false);
   assert(await p.evaluate(()=>play12Playback.practiceEvents.every(s=>s.events.every(e=>e.midi>=60&&e.midi<=84))));
   assert.deepEqual(errors,[]);
   console.log(id,'visualization, native paste/drop, restore and layout passed');
   await p.close();
  }
 }finally{await b.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
