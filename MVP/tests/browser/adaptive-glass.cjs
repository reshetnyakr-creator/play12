'use strict';

const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const base=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8821';
const profiles=[[1440,900],[820,1180],[1180,820],[768,1024],[375,667],[667,375]];

async function swipe(page, x, y, distance){
  const cdp=await page.context().newCDPSession(page);
  try{
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    for(let i=1;i<=12;i++){
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+distance*i/12,y}]});
      await page.waitForTimeout(15);
    }
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }finally{await cdp.detach();}
}

async function run(){
 const browser=await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
 try{
  for(const [width,height] of profiles)for(const lang of ['en','ru']){
   const p=await browser.newPage({viewport:{width,height},hasTouch:width<1200,isMobile:width<1200});
   const errors=[];
   p.on('pageerror',error=>errors.push(error.message));
   await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
   const prefix=lang==='ru'?'/ru':'';
   const landing=prefix+'/';
   for(const kind of ['landing','menu','main','tutorial']){
    await p.goto(base+(kind==='landing'?landing:prefix+'/MVP/'+kind+'/'));
    if(kind==='tutorial'){
      await p.waitForFunction(()=>window.play12Onboarding&&window.play12Playback);
      await p.locator('#onboarding-start').click();
      await p.locator('#onboarding-demo').click();
    }
    if(['main','tutorial'].includes(kind))await p.waitForFunction(()=>document.querySelector('.training-three-zones')?.dataset.activeZone==='center');
    const header=p.locator('header.play12-glass-header');
    await header.waitFor();
    assert.equal(await header.locator('a').first().getAttribute('href'),landing);
    assert.deepEqual(await header.evaluate(e=>{const s=getComputedStyle(e);return [s.borderBottomWidth,s.boxShadow]}),['0px','none']);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(kind==='landing'&&width>=768&&width<=820){
     const result=await p.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      const p=rect('.button-primary'),a=rect('.buttons a:nth-child(2)'),b=rect('.download-trigger'),i=rect('.keyboard-img');
      return {valid:i.width>0&&i.top>=b.bottom&&i.bottom<=innerHeight&&i.width/i.height>1.49,
        side:Math.abs(a.width-b.width),height:Math.abs(a.height-b.height),full:Math.abs(p.width-(b.right-a.x)),width:p.width};
     });
     assert(result.valid&&result.side<.5&&result.height<.5&&result.full<.5&&result.width<=460);
    }
    if(['main','tutorial'].includes(kind)){
      await p.locator('#piano-view .piano-geometric').waitFor();
      const art=await p.locator('#piano-view svg.play12-piano-svg').evaluate(e=>{
        const matrix=e.getScreenCTM();
        return {ratio:Math.abs(matrix.a-matrix.d),square:!e.querySelector('.piano-key-face')?.getAttribute('d').includes('Q')};
      });
      assert(art.square&&art.ratio<.001,JSON.stringify(art));
      assert.deepEqual(await p.evaluate(()=>['.main-profile','#playback-stage','.training-skill-card','#practice-loop-board']
        .map(selector=>getComputedStyle(document.querySelector(selector)).backgroundColor)),[
        'rgba(233, 110, 64, 0.1)','rgba(245, 211, 74, 0.12)','rgba(206, 249, 50, 0.12)','rgba(206, 249, 50, 0.12)'
      ]);
      if(width===820&&kind==='main'){
       const zone=()=>p.locator('.training-three-zones').getAttribute('data-active-zone');
       const use=to=>p.locator(`[data-zone-target="${to}"]:visible`).click();
       const state=()=>p.evaluate(()=>[play12Playback.clock.position,play12Playback.runtimeZeroNote,play12Playback.getPracticeSettings()]);
       const initial=await state();
       await use(2);assert.equal(await zone(),'right');
       await use(1);assert.equal(await zone(),'center');
       await use(0);assert.equal(await zone(),'left');
       await use(1);assert.equal(await zone(),'center');
       await swipe(p,60,280,620);
       await p.waitForFunction(()=>document.querySelector('.training-three-zones').dataset.activeZone==='left');
       await use(1);
       await swipe(p,width-65,280,-620);
       await p.waitForFunction(()=>document.querySelector('.training-three-zones').dataset.activeZone==='right');
       await use(1);
       await p.setViewportSize({width:1180,height:820});
       await p.waitForFunction(()=>!!document.querySelector('.is-three-wide'));
       assert.equal(await p.locator('.training-zone-hint:visible').count(),0);
       await p.setViewportSize({width,height});
       await p.waitForFunction(()=>!!document.querySelector('.is-three-narrow'));
       assert.deepEqual(await state(),initial);
      }
    }
   }
   assert.deepEqual(errors,[]);
   console.log(width,height,lang,'PASS');
   await p.close();
  }
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
