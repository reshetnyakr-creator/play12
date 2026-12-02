'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8860';
const baseline=process.env.PLAY12_TEST_BASELINE_URL;
const previous=process.env.PLAY12_TEST_PREVIOUS_URL;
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
  const artwork=old?null:piano.cardTheme.desktopArtwork;
  const glyphIndices=[78,79,80,83,88,82,84,81,89,85,86,87];
  const parser=new DOMParser();
  const sources=artwork?Object.fromEntries(await Promise.all(Object.entries(piano.cardTheme.stripUrls)
    .map(async ([color,url])=>[color,parser.parseFromString(await (await fetch(url)).text(),'image/svg+xml')]))):null;
  const rows=[];
  for(const [low,high] of [[21,108],[36,96],[40,88],[48,84],[52,76],[49,85],[53,77]])for(let zero=21;zero<=32;zero++){
   piano.setWorkspaceKeyboard('desktop',{min:low,max:high});
   piano.setZeroMidi(zero);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const cards=[],fragments=[];
   const clipLeft=+piano.cardClipRect.getAttribute('x');
   const clipRight=clipLeft+ +piano.cardClipRect.getAttribute('width');
   const strips=[...piano.svg.querySelectorAll('.piano-card-strip')];
   assertArtwork(strips);
   for(const strip of strips){
    const x=+strip.getAttribute('x'),scale=+strip.getAttribute('width')/432;
    const start=+strip.dataset.zeroMidi;
    const color=strip.dataset.colorCycle;
    const adjusted=artwork?parser.parseFromString(await (await fetch(strip.getAttribute('href'))).text(),'image/svg+xml'):null;
    const original=sources?.[color];
    const movedNodes=adjusted?.querySelectorAll('text');
    const originalNodes=original?.querySelectorAll('text');
    for(const [index,[a,b]] of (artwork?artwork[color].bounds:glyphs).entries()){
     let dx=0;
     if(adjusted){
      const node=movedNodes[glyphIndices[index]],base=originalNodes[glyphIndices[index]];
      if(node.getAttribute('visibility')==='hidden'){
       node.removeAttribute('visibility');
       continue;
      }
      const transform=node.getAttribute('transform');
      const originalTransform=base.getAttribute('transform');
      if(transform!==originalTransform){
       const prefix=/^translate\(([^ ]+) 0\) ?/.exec(transform);
       if(!prefix||transform.slice(prefix[0].length)!==(originalTransform??''))throw Error('Glyph reshaped');
       dx=Number(prefix[1]);
       if(originalTransform===null)node.removeAttribute('transform');
       else node.setAttribute('transform',originalTransform);
      }
     }
     const left=x+(a+dx)*scale,right=x+(b+dx)*scale,midi=start+index,center=(left+right)/2;
     if(left<clipLeft-1e-8&&right>clipLeft+1e-8||left<clipRight-1e-8&&right>clipRight+1e-8){
      fragments.push({symbol:'0123456789XY'[index],left,right});
     }
     if(left<clipLeft-1e-8||right>clipRight+1e-8)continue;
     const key=piano.keyAnchors.get(midi);
     if(!key)throw Error('Visible out-of-range glyph '+midi);
     const symbol='0123456789XY'[index];
     if(symbol!==piano.keys.get(midi).dataset.play12Symbol)throw Error('Incorrect symbol '+midi);
     const error=Math.abs(center-(key.left+key.right)/2);
     if(!old&&(center<key.left||center>key.right))throw Error('Glyph outside its physical key '+midi);
     if(artwork){
      const previous=piano.keyAnchors.get(midi-1),next=piano.keyAnchors.get(midi+1);
      const visibleLeft=key.type==='white'&&previous?.type==='black'?Math.max(key.left,previous.right):key.left;
      const visibleRight=key.type==='white'&&next?.type==='black'?Math.min(key.right,next.left):key.right;
      if(left<visibleLeft-1e-8||right>visibleRight+1e-8)throw Error('Glyph outside upper face '+midi);
     }
     cards.push({midi,symbol,left,right,error});
    }
    if(adjusted&&!adjusted.documentElement.isEqualNode(original.documentElement))throw Error('Original SVG structure changed');
   }
   function assertArtwork(strips){
    if(old)return;
    if(piano.svg.querySelector('.piano-key-card'))throw Error('Artwork was fragmented');
    const scale=7*23.5/432;
    for(const strip of strips){
     if(strip.localName!=='image'||(!artwork&&strip.getAttribute('href')!==piano.cardTheme.stripUrls[strip.dataset.colorCycle])||
       Math.abs(+strip.getAttribute('width')-432*scale)>1e-8||
       Math.abs(+strip.getAttribute('height')-128*scale)>1e-8||
       Math.abs(+strip.getAttribute('y'))>1e-8)throw Error('Original strip geometry changed');
    }
    for(let i=1;i<strips.length;i++){
     if(Math.abs(+strips[i].getAttribute('x')-+strips[i-1].getAttribute('x')-432*scale)>1e-8){
      throw Error('Adjacent strips do not meet');
     }
    }
   }
   rows.push({low,high,zero,keys:piano.keys.size,crop:[piano.cropLeft,piano.cropRight],clip:[clipLeft,clipRight],fragments,cards});
  }
  return rows;
 },old);
}

async function captureComparison(page,version){
 const setRange=async (min,max,zero)=>{
  await page.evaluate(({min,max,zero})=>{
   const piano=play12Playback.pianoView;piano.setWorkspaceKeyboard('desktop',{min,max});piano.setZeroMidi(zero);
  },{min,max,zero});
  await page.waitForTimeout(250);
 };
 const piano=page.locator('#piano-view');
 await setRange(21,108,21);
 await page.screenshot({path:join(output,version+'-main.png')});
 await piano.screenshot({path:join(output,version+'-88.png')});
 await page.locator('#practice-loop-board').screenshot({path:join(output,version+'-practice.png')});
 for(const [min,max,zero] of [[36,96,27],[40,88,22],[48,84,24],[52,76,29]]){
  await setRange(min,max,zero);
  await piano.screenshot({path:join(output,version+'-'+min+'-'+max+'.png')});
 }
 await setRange(21,108,21);
}

(async()=>{
 const browser=await chromium.launch(proxy?{proxy:{server:proxy}}:{});
 const page=async()=>{
  const p=await browser.newPage({viewport:{width:1440,height:900},ignoreHTTPSErrors:!!proxy});
  await p.route('**/*',r=>[origin,baseline,previous].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  await p.addInitScript(()=>localStorage.setItem('play12.import.help-seen.v1','1'));
  return p;
 };
 try{
  const baselineHeights=new Map();
  for(const [base,version] of [[baseline,'v14'],[previous,'v15']]){
   if(!base)continue;
   const b=await page();await loadMain(b,base,'ru');
   for(const [width,height] of [[1024,768],[1440,900],[1920,1080]]){
    await b.setViewportSize({width,height});await b.waitForTimeout(300);
    baselineHeights.set(width,(await b.locator('#practice-loop-board').boundingBox()).height);
   }
   await b.setViewportSize({width:1440,height:900});await b.waitForTimeout(300);
   if(version==='v14'){
    const rows=await measureCards(b,true);
    fs.writeFileSync(join(output,'keyboard-before.json'),JSON.stringify(rows));
   }
   await captureComparison(b,version);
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
     const upper=document.querySelector('#practice-board button').getBoundingClientRect();
     const lower=[...document.querySelectorAll('#practice-loop-board .round-controls button')];
     const rendered=lower.map(e=>e.getBoundingClientRect());
     const row=document.querySelector('.round-controls').getBoundingClientRect();
     const topStyle=getComputedStyle(document.querySelector('#practice-board button'));
     const timeline=document.querySelector('#round-timeline').getBoundingClientRect();
     return {height:board.height,space:Math.min(...rendered.map(r=>board.bottom-r.bottom)),
       circle:rects('#practice-loop-board .round-stepper button').map(r=>[r.width,r.height]),
       upper:upper.height, font:topStyle.fontSize, timelineHeight:timeline.height, timelineTop:timeline.top-board.top,
       lower:lower.map((e,i)=>({height:rendered[i].height, font:getComputedStyle(e).fontSize,
         left:rendered[i].left,right:rendered[i].right,top:rendered[i].top,
         border:getComputedStyle(e).borderTopWidth})),row:[row.left,row.right],border:topStyle.borderTopWidth};
    });
    assert(a.circle.length===4&&a.circle.every(([w,h])=>Math.abs(w-h)<.05&&Math.abs(h-a.upper)<.05));
    assert(a.lower.length===7&&a.lower.every(e=>Math.abs(e.top-a.lower[0].top)<.05&&
      Math.abs(e.height-a.upper)<.05&&e.font===a.font&&e.border===a.border));
    assert(a.lower.every((e,i)=>e.left>=a.row[0]-.05&&e.right<=a.row[1]+.05&&(!i||e.left>a.lower[i-1].right)));
    if(baselineHeights.has(width))assert(Math.abs(a.height-baselineHeights.get(width))<.1);
    assert(a.space>=4&&a.timelineHeight>=20,JSON.stringify(a));
    console.log(lang,width,'board',JSON.stringify(a));
   }
   await p.setViewportSize({width:1440,height:900});await p.waitForTimeout(420);
   await p.locator('#practice-loop-board').screenshot({path:join(output,lang+'-practice.png')});
   const roundState=()=>p.evaluate(()=>play12Playback.roundBoard.controlState());
   const click=id=>p.locator('#'+id).click();
   await click('practice-board-mode');
   assert.equal(await p.locator('#practice-board-mode').getAttribute('aria-pressed'),'true');
   await click('round-loop-toggle');
   const start=await roundState();
   assert(start.loop);
   await click('round-to-plus');
   assert.equal((await roundState()).to,start.to+1);
   await click('round-from-plus');
   assert.equal((await roundState()).from,start.from+1);
   await click('round-from-minus');
   await click('round-to-minus');
   assert.deepEqual(await roundState(),start);
   const precount=p.locator('#round-precount-toggle');
   await click('round-precount-toggle');
   assert.equal(await precount.getAttribute('aria-pressed'),'true');
   await p.mouse.move(0,0);
   await p.waitForTimeout(300);
   const activeStyle=await p.locator('#round-loop-toggle').evaluate(node=>{
    const css=getComputedStyle(node);
    return [css.backgroundColor,css.outlineColor];
   });
   assert.deepEqual(activeStyle,['rgb(206, 249, 50)','rgb(17, 17, 17)']);
   await p.locator('#practice-loop-board').screenshot({path:join(output,lang+'-practice-active.png')});
   await click('round-precount-toggle');
   await click('round-range-reset');
   assert.equal((await roundState()).loop,false);
   await click('practice-board-mode');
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
    assert.deepEqual(row.fragments,[]);
    const mapped=Array.from({length:row.keys},(_,i)=>row.low+i).filter(m=>m>=row.zero&&m<row.zero+84);
    assert(mapped.slice(1,-1).every(m=>row.cards.some(card=>card.midi===m)),JSON.stringify(row));
    for(const c of row.cards){
     count++;maxError=Math.max(maxError,c.error);
     assert(c.left>=row.crop[0]-1e-8&&c.right<=row.crop[1]+1e-8);
    }
   }
   fs.writeFileSync(join(output,lang+'-keyboard-after.json'),JSON.stringify(rows));
   console.log(lang,rows.length,'ranges/zeros',count,'cards; maximum error',maxError);
   await captureComparison(p,'v151-'+lang);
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
     // Compare both note bodies in the same frame so a late score layout
     // does not turn a shared board offset into apparent vertical drag.
     const actual=await ghost.evaluate((copy,id)=>{
      const source=[...copy.ownerSVGElement.querySelectorAll('g[data-event-id]')].find(node=>node.dataset.eventId===id);
      const body=copy.querySelector('rect').getBoundingClientRect();
      const original=source.querySelector('rect').getBoundingClientRect();
      return {x:body.left+body.width/2,y:body.top+body.height/2,originalY:original.top+original.height/2};
     },note.id);
     assert(Math.abs(actual.x-x)<1);
     assert(Math.abs(actual.y-actual.originalY)<1);
     evidence.push({hand,i,x,y:actual.y,originalY:actual.originalY});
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
