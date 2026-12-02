'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8860';
const baseline=process.env.PLAY12_TEST_BASELINE_URL;
const output=process.env.PLAY12_TEST_OUTPUT_DIR||'/tmp/play12-v15';
const proxy=process.env.PLAY12_TEST_PROXY;
fs.mkdirSync(output,{recursive:true});

async function loadMain(page,base,lang){
 const prefix=lang==='ru'?'/ru':'';
 await page.goto(base+prefix+'/MVP/import/',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.getElementById('file')?.disabled===false);
 await page.locator('#file').setInputFiles('MVP/tests/fixtures/piano-workspace.musicxml');
 await page.locator('#save').click();
 await page.waitForFunction(()=>window.play12MainController?.document&&document.querySelector('.piano-geometric'));
}
async function measureCards(page,old){
 return page.evaluate(async old=>{
  const piano=play12Playback.pianoView;
  const glyphs=[[1.24,34.39],[43.08,66.03],[77.59,100.55],[113.10,137.02],
    [148.86,171.81],[184.53,207.48],[221.54,244.89],[258.54,281.49],
    [294.53,317.48],[330.01,352.97],[361.43,394.58],[397.43,430.57]];
  const rows=[];
  for(const [low,high] of [[21,108],[36,96],[40,88],[48,84],[52,76],[49,85],[53,77]])for(let zero=21;zero<=32;zero++){
   piano.setWorkspaceKeyboard('desktop',{min:low,max:high});
   piano.setZeroMidi(zero);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const cards=[];
   for(const [midi,box] of piano.keyAnchors){
    const cycle=Math.floor((midi-zero)/12),index=((midi-zero)%12+12)%12;
    const key=(box.left+box.right)/2;
    if(old){
     if(cycle<0||cycle>=7)continue;
     const strip=piano.svg.querySelector(`.piano-card-strip[data-cycle-index="${cycle}"]`);
     if(!strip)continue;
     const x=+strip.getAttribute('x'),scale=+strip.getAttribute('width')/432;
     const [a,b]=glyphs[index],left=x+a*scale,right=x+b*scale;
     cards.push({midi,key,symbol:'0123456789XY'[index],left,right,center:(left+right)/2,
       error:Math.abs((left+right)/2-key)});
    }else{
     const card=piano.svg.querySelector(`.piano-key-card[data-midi="${midi}"]`);
     if(!card){
      if(cycle>=0&&cycle<7)throw Error('Missing card for '+midi);
      continue;
     }
     if(card.dataset.symbol!==piano.keys.get(midi).dataset.play12Symbol||
       card.dataset.symbol!=='0123456789XY'[index]||
       card.dataset.colorCycle!==piano.cardTheme.cycleNames[cycle])throw Error('Invalid MIDI/symbol/color mapping '+midi);
     const [sourceLeft,,sourceWidth]=card.getAttribute('viewBox').split(' ').map(Number);
     const [a,b]=glyphs[index];
     if(a<sourceLeft||b>sourceLeft+sourceWidth)throw Error('Clipped source symbol '+midi);
     const left=+card.getAttribute('x'),width=+card.getAttribute('width');
     const symbolLeft=left+(a-sourceLeft)*width/sourceWidth,symbolRight=left+(b-sourceLeft)*width/sourceWidth;
     const center=(symbolLeft+symbolRight)/2;
     cards.push({midi,key,symbol:card.dataset.symbol,left,right:left+width,symbolLeft,symbolRight,center,error:Math.abs(center-key)});
    }
   }
   const clipLeft=+piano.cardClipRect.getAttribute('x'),clipRight=clipLeft+ +piano.cardClipRect.getAttribute('width');
   const fragments=[];
   if(old)for(const strip of piano.svg.querySelectorAll('.piano-card-strip')){
    const x=+strip.getAttribute('x'),scale=+strip.getAttribute('width')/432;
    for(const [index,[a,b]] of glyphs.entries()){
     const left=x+a*scale,right=x+b*scale;
     if(left<clipLeft&&right>clipLeft||left<clipRight&&right>clipRight)fragments.push({symbol:'0123456789XY'[index],left,right});
    }
   }
   rows.push({low,high,zero,keys:piano.keys.size,crop:[piano.cropLeft,piano.cropRight],clip:[clipLeft,clipRight],fragments,cards});
  }
  return rows;
 },old);
}

(async()=>{
 const browser=await chromium.launch(proxy?{proxy:{server:proxy}}:{});
 const page=async()=>{
  const p=await browser.newPage({viewport:{width:1440,height:900},ignoreHTTPSErrors:!!proxy});
  await p.route('**/*',r=>[origin,baseline].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  await p.addInitScript(()=>localStorage.setItem('play12.import.help-seen.v1','1'));
  return p;
 };
 try{
  const baselineHeights=new Map();
  if(baseline){
   const b=await page();await loadMain(b,baseline,'ru');
   await b.screenshot({path:join(output,'baseline-main.png')});
   for(const [width,height] of [[1024,768],[1440,900],[1920,1080]]){
    await b.setViewportSize({width,height});await b.waitForTimeout(420);
    baselineHeights.set(width,(await b.locator('#practice-loop-board').boundingBox()).height);
   }
   await b.setViewportSize({width:1440,height:900});await b.waitForTimeout(420);
   const before=await measureCards(b,true);
   fs.writeFileSync(join(output,'keyboard-before.json'),JSON.stringify(before));
   console.log('Baseline maximum error',Math.max(...before.flatMap(row=>row.cards.map(c=>c.error))));
   const example=before.find(row=>row.fragments.some(g=>g.symbol==='X'&&g.left<row.clip[0]));
   if(example){
    await b.evaluate(({low,high,zero})=>{
     const piano=play12Playback.pianoView;piano.setWorkspaceKeyboard('desktop',{min:low,max:high});piano.setZeroMidi(zero);
    },example);
    await b.waitForTimeout(300);
    await b.locator('#piano-view').screenshot({path:join(output,'baseline-clipped-X.png')});
   }
   await b.close();
  }
  for(const lang of ['ru','en']){
   const p=await page(),errors=[];
   p.on('pageerror',e=>errors.push(e.message));
   await loadMain(p,origin,lang);
   for(const [width,height] of [[1024,768],[1440,900],[1920,1080]]){
    await p.setViewportSize({width,height});await p.waitForTimeout(420);
    const layout=await p.evaluate(()=>['.mvp-site-header','.main-layout','.main-footer'].map(s=>document.querySelector(s).getBoundingClientRect().height/innerHeight));
    layout.forEach((v,i)=>assert(Math.abs(v-[.07,.74,.19][i])<.002));
    const a=await p.evaluate(()=>{
     const board=document.querySelector('#practice-loop-board').getBoundingClientRect();
     const rects=query=>[...document.querySelectorAll(query)].map(el=>el.getBoundingClientRect());
     return {height:board.height,space:Math.min(...rects('#practice-loop-board .round-controls > button').map(r=>board.bottom-r.bottom)),
       circle:rects('#practice-loop-board .round-stepper button').map(r=>[r.width,r.height]),
       lower:rects('#practice-loop-board .round-controls > button').map(r=>[r.top,r.height])};
    });
    assert(a.circle.length===4&&a.circle.every(([w,h])=>Math.abs(w-h)<.05));
    assert(a.lower.length===3&&a.lower.every(([top,height])=>Math.abs(top-a.lower[0][0])<.05&&height===a.lower[0][1]));
    if(baselineHeights.has(width))assert(Math.abs(a.height-baselineHeights.get(width))<.1);
    assert(a.space>1,`Bottom gap ${a.space} at ${width}`);
    console.log(lang,width,'board',JSON.stringify(a));
   }
   await p.setViewportSize({width:1440,height:900});await p.waitForTimeout(420);
   await p.locator('#practice-loop-board').screenshot({path:join(output,lang+'-practice.png')});
   const pencil=p.locator('.main-profile-pencil');
   assert.equal(await p.locator('.main-profile-name-text').isVisible(),false);
   assert.equal(await pencil.locator('svg').innerHTML(),await p.locator('.main-melody [aria-label="'+(lang==='ru'?'Редактировать':'Edit')+'"] svg').first().innerHTML());
   await pencil.click();
   await p.locator('.main-profile input').fill('Long Play12 practice name '.repeat(3));
   await p.locator('.main-profile form button').click();
   await p.waitForFunction(()=>document.querySelector('.main-profile strong').textContent.startsWith('Long Play12'));
   await p.locator('.main-profile').screenshot({path:join(output,lang+'-profile.png')});
   const dialog=p.locator('.round-navigator-dialog');
   const selector=p.locator('#round-navigator .round-navigator-number');
   await selector.click();await dialog.waitFor();
   const input=dialog.locator('input');
   assert.equal(await input.inputValue(),'1');
   assert(await input.evaluate(n=>document.activeElement===n&&n.selectionStart===0&&n.selectionEnd===n.value.length));
   assert.equal(await dialog.locator('button').last().innerText(),lang==='ru'?'Отмена':'Cancel');
   await dialog.screenshot({path:join(output,lang+'-round-dialog.png')});
   const total=await p.evaluate(()=>play12Playback.rounds.length);
   for(const invalid of ['', '-1','1.5',String(total+1)]){
    await input.fill(invalid);await input.press('Enter');assert(await dialog.isVisible());
    assert.equal(await selector.innerText(),'1');
   }
   await p.keyboard.press('Escape');assert.equal(await dialog.isVisible(),false);
   await selector.click();await input.fill(String(total));await input.press('Enter');
   assert.equal(await selector.innerText(),String(total));
   await selector.click();await input.fill('1');await dialog.locator('button').first().click();
   assert.equal(await selector.innerText(),'1');
   const rows=await measureCards(p,false);
   assert.equal(rows.length,84);
   let count=0,maxError=0;
   for(const row of rows){
    assert.equal(row.keys,row.high-row.low+1);
    for(const c of row.cards){
     count++;maxError=Math.max(maxError,c.error);
     assert(c.error<1e-8);
     assert(c.left>=row.crop[0]-1e-8&&c.right<=row.crop[1]+1e-8);
     assert(c.symbolLeft>=c.left-1e-8&&c.symbolRight<=c.right+1e-8);
    }
    for(let i=1;i<row.cards.length;i++)assert(row.cards[i-1].right<=row.cards[i].left+1e-8);
   }
   fs.writeFileSync(join(output,lang+'-keyboard-after.json'),JSON.stringify(rows));
   console.log(lang,rows.length,'ranges/zeros',count,'cards; maximum error',maxError);
   await p.locator('#piano-view').screenshot({path:join(output,lang+'-keyboard-edges.png')});
   await p.evaluate(()=>{
    const piano=play12Playback.pianoView;
    piano.setWorkspaceKeyboard('desktop',{min:36,max:96});piano.setZeroMidi(27);
   });
   await p.waitForTimeout(300);
   assert.equal(await p.locator('.piano-key-card[data-midi="37"][data-symbol="X"]').count(),1);
   await p.locator('#piano-view').screenshot({path:join(output,lang+'-aligned-X.png')});
   await p.evaluate(()=>{
    const piano=play12Playback.pianoView;
    piano.setWorkspaceKeyboard('desktop',{min:21,max:108});piano.setZeroMidi(21);
   });
   await p.waitForTimeout(300);
   await p.locator('#piano-view').screenshot({path:join(output,lang+'-keyboard-88.png')});
   await p.locator('.main-melody[aria-current] [aria-label="'+(lang==='ru'?'Редактировать':'Edit')+'"]').click();
   await p.locator('#main-edit-tools').waitFor();
   const before=await p.evaluate(()=>JSON.stringify(play12MainController.document.score));
   const evidence=[];
   for(const hand of ['L','R']){
    const note=await p.evaluate(hand=>{
     const nodes=document.querySelectorAll(`#play12-score g[data-event-id][data-hand="${hand}"]`);
     for(const node of nodes){
      const b=node.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;
      if(document.elementFromPoint(x,y)?.closest('g[data-event-id]')!==node)continue;
      const svg=node.ownerSVGElement,cell=+svg.dataset.fingerColumnWidth,start=hand==='R'?+svg.dataset.rightHandStart:0;
      const columns=Array.from({length:5},(_,i)=>new DOMPoint(start+(i+.5)*cell,0).matrixTransform(svg.getScreenCTM()).x);
      return {id:node.dataset.eventId,finger:+node.dataset.finger,x,y,columns};
     }
    },hand);
    assert(note,'No visible '+hand+' note');
    const ghost=p.locator('.main-note-drag-ghost');
    await p.mouse.move(note.x,note.y);await p.mouse.down();
    for(const [i,x] of note.columns.entries()){
     await p.mouse.move(x,Math.max(3,note.y-30-i*10));await p.waitForTimeout(120);
     assert.equal(await ghost.getAttribute('data-finger'),String(hand==='L'?5-i:i+1));
     const actual=await ghost.boundingBox();
     assert(Math.abs(actual.x+actual.width/2-x)<1);
     assert(Math.abs(actual.y+actual.height/2-note.y)<1);
     evidence.push({hand,i,x,y:actual.y+actual.height/2});
    }
    assert.equal(await ghost.evaluate(e=>getComputedStyle(e).opacity),'0.25');
    await p.mouse.move(hand==='L'?0:1435,30);await p.waitForTimeout(140);
    assert.equal(await ghost.getAttribute('data-finger'),'5');
    await p.screenshot({path:join(output,lang+'-drag-'+hand+'.png')});
    await p.mouse.up();
    assert.equal(await ghost.count(),0);
    assert.equal(await p.evaluate(id=>play12MainController.document.manual[id]??null,note.id),null);
    if(hand==='L'){
     const target=note.finger===5?4:5;
     await p.mouse.move(note.x,note.y);await p.mouse.down();
     await p.mouse.move(note.columns[5-target],note.y-12,{steps:5});await p.mouse.up();
     await p.waitForFunction(({id,target})=>play12MainController.document.manual[id]===target,{id:note.id,target});
     await p.locator('#main-undo').click();
     await p.waitForFunction(id=>!play12MainController.document.manual[id],note.id);
     await p.locator('#main-redo').click();
     await p.waitForFunction(({id,target})=>play12MainController.document.manual[id]===target,{id:note.id,target});
     await p.locator('#main-save').click();
     await p.waitForFunction(async({id,target})=>(await Play12Editor.Store.get(play12MainController.document.id)).manual[id]===target,{id:note.id,target});
    }
   }
   assert.equal(await p.evaluate(()=>JSON.stringify(play12MainController.document.score)),before);
   fs.writeFileSync(join(output,lang+'-drag-coordinates.json'),JSON.stringify(evidence,null,2));
   await p.screenshot({path:join(output,lang+'-main.png')});
   assert.deepEqual(errors,[]);
   await p.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
