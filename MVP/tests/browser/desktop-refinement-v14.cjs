'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8850';
const output=process.env.PLAY12_TEST_OUTPUT_DIR||'/tmp/play12-v14';
const proxy=process.env.PLAY12_TEST_PROXY;
fs.mkdirSync(output,{recursive:true});

(async()=>{
 const browser=await chromium.launch(proxy?{proxy:{server:proxy}}:{});
 try{
  const inventories=[];
  for(const lang of ['en','ru']){
   const p=await browser.newPage({viewport:{width:1440,height:900},ignoreHTTPSErrors:!!proxy});
   const errors=[];
   p.on('pageerror',e=>errors.push(e.message));
   await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   const prefix=lang==='ru'?'/ru':'';
   await p.goto(origin+prefix+'/');
   const main=p.locator('.buttons .button-primary').first(), secondary=p.locator('.buttons .button:not(.button-primary)').first();
   const colors=locator=>locator.evaluate(el=>{const s=getComputedStyle(el);return [s.backgroundColor,s.borderColor,s.color];});
   await main.waitFor();
   assert.deepEqual(await colors(main),['rgb(206, 249, 50)','rgb(206, 249, 50)','rgb(17, 17, 17)']);
   assert.deepEqual(await colors(secondary),['rgba(0, 0, 0, 0)','rgb(206, 249, 50)','rgb(17, 17, 17)']);
   await p.screenshot({path:join(output,lang+'-home-normal.png')});
   for(const action of [main,secondary]){
    await action.hover();await p.waitForTimeout(300);
    assert.deepEqual(await colors(action),['rgb(233, 110, 64)','rgb(233, 110, 64)','rgb(255, 255, 255)']);
    await action.screenshot({path:join(output,lang+'-'+(action===main?'primary':'secondary')+'-hover.png')});
    await p.mouse.move(0,0);await p.waitForTimeout(300);
    assert.equal((await colors(action))[2],'rgb(17, 17, 17)');
   }
   for(const path of ['/manual.html','/manifesto.html','/practice.html','/intermediate.html','/cards.html','/MVP/menu/','/MVP/tutorial/','/MVP/import/']){
    await p.goto(origin+prefix+path);
    if(path.endsWith('/import/'))await p.locator('.import-help-dialog button').click();
    if(path.endsWith('/tutorial/'))await p.waitForFunction(()=>window.play12Playback);
    const count=await p.evaluate(()=>[
      [...document.styleSheets].some(sheet=>sheet.href?.includes('play12-buttons.css')),
      document.querySelectorAll('button,a.button,a.mvp-button,label.button').length
    ]);
    assert(count[0],prefix+path);
    inventories.push([lang,path,count[1]]);
    if(['/MVP/tutorial/','/MVP/import/'].includes(path))await p.screenshot({path:join(output,lang+path.replaceAll('/','-')+'.png')});
   }
   await p.locator('#file').setInputFiles('MVP/tests/fixtures/piano-workspace.musicxml');
   await p.locator('#save').click();
   await p.waitForFunction(()=>window.play12MainController?.document&&document.querySelector('.piano-geometric'));
   const measure=()=>p.evaluate(()=>['.mvp-site-header','.main-layout','.main-footer'].map(s=>document.querySelector(s).getBoundingClientRect().height/innerHeight));
   for(const [width,height] of [[1024,768],[1440,900],[1920,1080]]){
    await p.setViewportSize({width,height});await p.waitForTimeout(420);
    console.log(lang,width,height,await measure());
    (await measure()).forEach((actual,i)=>assert(Math.abs(actual-[.07,.74,.19][i])<.002));
   }
   await p.setViewportSize({width:1440,height:900});await p.waitForTimeout(150);
   await p.screenshot({path:join(output,lang+'-main.png')});
   const piano=await p.evaluate(async()=>{
    const p=play12Playback.pianoView, rows=[];
    for(const [low,high] of [[21,108],[36,96],[40,88],[48,84],[52,76]])for(const zero of [21,22,25,26]){
     p.setWorkspaceKeyboard('desktop',{min:low,max:high});p.setZeroMidi(zero);
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     rows.push({low,high,zero,keys:p.keys.size,crop:[p.cropLeft,p.cropRight],
       clip:[+p.mount.dataset.cardClipLeft,+p.mount.dataset.cardClipRight]});
    }
    const pKeys=[...p.keys.keys()];
    p.showFunctionOverlay(new Map(pKeys.slice(0,8).map((midi,index)=>[midi,
      window.Play12I18n.t(['Met','BPM−','BPM+','Prev','Next','Play','Pause','Restart'][index])])),pKeys.at(-1));
    return {rows,white:[...p.commandOverlay.querySelectorAll('.is-white-key rect')].every(node=>node.getAttribute('mask')?.includes('white-mask')),
      black:[...p.commandOverlay.querySelectorAll('.is-black-key rect')].every(node=>!node.hasAttribute('mask'))};
   });
   assert(piano.rows.every(r=>r.keys===r.high-r.low+1&&r.clip[0]>=r.crop[0]&&r.clip[1]<=r.crop[1]));
   // Card clipping may trim an edge glyph without changing the physical keyboard crop.
   assert(piano.rows.every(r=>r.clip[0]<r.clip[1]&&r.clip[0]-r.crop[0]<=23.5&&r.crop[1]-r.clip[1]<=23.5));
   assert(piano.white&&piano.black);
   await p.locator('#piano-view').screenshot({path:join(output,lang+'-function-and-edges.png')});
   await p.evaluate(()=>play12Playback.pianoView.hideFunctionOverlay());
   const record=()=>p.evaluate(()=>({quarter:play12Playback.clock.position,round:document.querySelector('#round-navigator .round-navigator-number').textContent,
     offset:parseFloat(document.querySelector('#round-navigator').style.getPropertyValue('--round-nav-offset'))}));
   await p.locator('#play').click();
   const frames=[];
   for(let i=0;i<72;i++){frames.push(await record());await p.waitForTimeout(42);}
   assert(new Set(frames.map(f=>f.offset)).size>10);
   assert(new Set(frames.map(f=>f.round)).size>1);
   assert(frames.every((f,i)=>i===0||f.offset>=frames[i-1].offset));
   await p.locator('#pause').click();await p.waitForTimeout(500);
   const still=await record();await p.waitForTimeout(250);assert.equal((await record()).offset,still.offset);
   const thumb=p.locator('#round-navigator'), bound=await thumb.boundingBox(), drag=[];
   await p.mouse.move(bound.x+bound.width/2,bound.y+bound.height/2);
   await p.mouse.down();
   for(let dy=8;dy<=45;dy+=4){
    await p.mouse.move(bound.x+bound.width/2,bound.y+bound.height/2-dy);
    await p.waitForTimeout(24);drag.push(await record());
   }
   await p.mouse.up();
   assert(new Set(drag.map(f=>f.offset)).size>5);
   const beforeArrow=await record();
   await thumb.locator('button').first().click();await p.waitForTimeout(180);
   assert.equal(+(await record()).round,+beforeArrow.round+1);
   fs.writeFileSync(join(output,lang+'-round-motion.json'),JSON.stringify({frames,drag,piano},null,2));
   await p.locator('.main-melody[aria-current] [aria-label="'+(lang==='ru'?'Редактировать':'Edit')+'"]').click();
   await p.locator('#main-edit-tools').waitFor();
   await p.locator('#restart').click();
   const n=await p.evaluate(()=>{
    for(const node of document.querySelectorAll('#play12-score g[data-event-id]')){
     const r=node.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
     if(document.elementFromPoint(x,y)?.closest('g[data-event-id]')===node)return {x,y};
    }
    return null;
   });
   assert(n,'No hit-testable note in the visible editing area');
   await p.mouse.move(n.x,n.y);
   await p.mouse.down();
   await p.mouse.move(n.x+14,n.y-10,{steps:4});
   const ghost=p.locator('.main-note-drag-ghost');
   await ghost.waitFor();
   assert.equal(await ghost.evaluate(e=>getComputedStyle(e).opacity),'0.25');
   await p.screenshot({path:join(output,lang+'-note-drag.png')});
   await p.keyboard.press('Escape');await p.mouse.up();assert.equal(await ghost.count(),0);
   await p.evaluate(()=>{
     const p=play12Playback;
     p.setRuntimeZeroNote(p.referenceZeroNote+1);
     dispatchEvent(new CustomEvent('play12:zero-confirmed'));
   });
   const check=p.locator('dialog[aria-labelledby="main-fingering-check-title"]');
   await check.waitFor();
   assert.equal(await check.locator('button').count(),2);
   await p.screenshot({path:join(output,lang+'-fingering-check.png')});
   const original=await p.evaluate(()=>JSON.stringify(play12MainController.document.manual));
   await check.locator('button').last().click();
   assert.equal(await p.evaluate(()=>JSON.stringify(play12MainController.document.manual)),original);
   await p.evaluate(()=>dispatchEvent(new CustomEvent('play12:zero-confirmed')));
   assert.equal(await check.isVisible(),false);
   await p.evaluate(()=>{
     const p=play12Playback;
     p.setRuntimeZeroNote(p.referenceZeroNote+2);
     dispatchEvent(new CustomEvent('play12:zero-confirmed'));
   });
   await check.waitFor();
   const request=p.waitForRequest(r=>r.url().includes('/worker.js?'));
   await check.locator('button').first().click();
   await request;
   await check.waitFor({state:'hidden'});
   assert.equal(await p.evaluate(()=>JSON.stringify(play12MainController.document.manual)),original);
   assert.deepEqual(errors,[]);
   console.log(lang,'routes, button states, three layouts, keys and editor passed');
   await p.close();
  }
  fs.writeFileSync(join(output,'button-route-inventory.json'),JSON.stringify(inventories,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
