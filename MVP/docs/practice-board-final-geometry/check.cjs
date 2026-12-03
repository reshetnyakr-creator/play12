const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8770';
const baseline=process.env.PLAY12_TEST_BASELINE_URL;
const output=path.join(__dirname,'evidence');
fs.mkdirSync(output,{recursive:true});
const fixture='<score-partwise><work><work-title>Practice Board</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">'+Array.from({length:120},(_,i)=>`<measure number="${i+1}"><attributes><divisions>1</divisions><time><beats>1</beats><beat-type>4</beat-type></time><staves>2</staves></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><staff>1</staff></note><backup><duration>1</duration></backup><note><pitch><step>E</step><octave>3</octave></pitch><duration>1</duration><staff>2</staff></note></measure>`).join('')+'</part></score-partwise>';
const close=(a,b,label)=>assert(Math.abs(a-b)<.16,`${label}: ${a} vs ${b}`);
function same(a,b,label){
  for(const k of Object.keys(a))if(typeof a[k]==='number')close(a[k],b[k],label+' '+k);
    else if(typeof a[k]==='object')same(a[k],b[k],label+' '+k);
}
async function open(browser,base,lang,device){
  const page=await browser.newPage(device), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const url=base+(lang==='ru'?'/ru':'')+'/MVP/main/';
  await page.goto(url);
  await page.waitForFunction(()=>window.Play12MainData);
  await page.evaluate(async source=>{
    const score=Play12Editor.importXML(source,{'P1:1':'R','P1:2':'L'});
    for(const e of Play12Editor.events(score))e.source_fingering=2;
    const id='practice-geometry';
    await Play12Editor.Store.put({schema:'play12-editor-document/1',id,title:'Practice Board',source,sourceHash:await Play12Editor.hash(source),score,run:{assignments:{}},runs:[],mode:'source',manual:{},history:[],cursor:0,revision:1,userId:Play12MainData.profile().userId});
    Play12MainData.activate(id,true);
  },fixture);
  await page.goto(url+'?composition=practice-geometry');
  await page.waitForFunction(()=>window.play12MainController&&document.querySelector('.round-mini-block'));
  const nav=page.locator('[data-zone-tab="2"]');
  if(await nav.isVisible())await nav.click();
  await page.locator('#practice-loop-board').scrollIntoViewIfNeeded();
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  return {page,errors};
}
const measure=page=>page.evaluate(()=>{
  const board=document.querySelector('#practice-loop-board'), b=board.getBoundingClientRect(),css=getComputedStyle(board);
  const scale=b.width/board.offsetWidth;
  const rect=el=>{
    const r=el.getBoundingClientRect();
    return {x:r.x-b.x,y:r.y-b.y,w:r.width,h:r.height,end:r.right-b.x,bottom:r.bottom-b.y,cx:(r.left+r.right)/2-b.x,cy:(r.top+r.bottom)/2-b.y};
  };
  const get=s=>board.querySelector(s);
  const lower=[...board.querySelectorAll('.round-controls > button,.round-stepper > *')];

  const group=[...board.querySelectorAll('.round-stepper')].map(stepper=>[...stepper.children].map(rect));
  const bottom=[rect(get('#round-loop-toggle')),...group.flatMap(([label,minus,number,plus])=>[label,{...minus,end:plus.end,w:plus.end-minus.x}]),rect(get('#round-range-reset')),rect(get('#round-precount-toggle'))];
  const timeline=rect(get('#round-timeline'));
  const mini=[...board.querySelectorAll('.round-mini-block[data-round]')].find(el=>{
    const r=rect(el);return r.x>=timeline.x&&r.end<=timeline.end&&el.querySelector('.is-top')&&el.querySelector('.is-bottom');
  });
  const ribbons=mini&&[rect(mini),rect(mini.querySelector('.is-top')),rect(mini.querySelector('.is-bottom'))];
  const clipping=lower.filter(el=>{
    const r=document.createRange();r.selectNodeContents(el);
    return r.getBoundingClientRect().width>el.getBoundingClientRect().width+.5;
  }).map(el=>{const r=document.createRange();r.selectNodeContents(el);return [el.textContent,r.getBoundingClientRect().width,el.getBoundingClientRect().width,getComputedStyle(el).fontSize,b.width,board.offsetWidth];});
  return {w:b.width,h:b.height,frame:parseFloat(css.borderLeftWidth)*scale,top:[...get('#practice-board').children].map(rect),bottom,lower:lower.map(rect),group,timeline,playline:rect(get('#round-playhead')),ribbons,clipping};
});
function verify(m){
  const {top,bottom,group,w,h,frame,timeline,playline,ribbons}=m;
  const last=bottom.at(-1), inset=top[0].x-frame;
  for(const v of [top[0].y-frame,w-frame-top.at(-1).end,h-frame-last.bottom])close(v,inset,'inner inset');
  close(top[0].x,bottom[0].x,'left edges');
  close(top.at(-1).end,last.end,'right edges');
  const gap=top[1].x-top[0].end;
  top.forEach((r,i)=>{close(r.w,top[0].w,'top widths');close(r.h,top[0].h,'top heights');close(r.cy,top[0].cy,'top axis');if(i)close(r.x-top[i-1].end,gap,'top gaps');});
  m.lower.forEach(r=>{close(r.h,top[0].h,'bottom heights');close(r.cy,last.cy,'bottom axis');});
  for(const [i,j] of [[0,1],[2,3],[4,5],[5,6]])close(bottom[j].x-bottom[i].end,gap,'bottom gaps');
  group.forEach(g=>{close(g[1].x-g[0].end,gap,'From/To gap');close(g[1].w,g[3].w,'arrow symmetry');close(g[2].cx,(g[1].x+g[3].end)/2,'number centre');});
  group[0].forEach((r,i)=>{close(r.w,group[1][i].w,'identical steppers');close(r.h,group[1][i].h,'identical steppers');});
  close(timeline.cx,w/2,'centre x');close(timeline.cy,h/2,'centre y');close(playline.cx,w/2,'Playline');
  assert(ribbons,'no fully visible mini-round with ribbons');
  const [mini,upper,lower]=ribbons;
  close(mini.cy,h/2,'round number axis');close(upper.h,lower.h,'ribbon height');
  close(mini.cy-upper.bottom,lower.y-mini.cy,'ribbon symmetry');
  assert.deepEqual(m.clipping,[]);
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--no-sandbox']});
  try{
    const results=[];
    for(const [name,device] of [['desktop',{viewport:{width:1440,height:900}}],['tablet',{viewport:{width:1024,height:768},hasTouch:true,isMobile:true}],['phone',{viewport:{width:390,height:844},hasTouch:true,isMobile:true}],['small-phone',{viewport:{width:320,height:568},hasTouch:true,isMobile:true}],['tablet-portrait',{viewport:{width:768,height:1024},hasTouch:true,isMobile:true}]]){
      const pair=[];
      for(const lang of ['ru','en']){
        const {page,errors}=await open(browser,origin,lang,device);
        const m=await measure(page);
        verify(m);
        const shot=page.locator('#practice-loop-board');
        await shot.screenshot({path:path.join(output,`${name}-${lang}-after.png`)});
        if(baseline){
          const before=await open(browser,baseline,lang,device);
          const b=await measure(before.page);
          close(b.w,m.w,'baseline width');
          if(lang!=='en'||!['phone','small-phone'].includes(name))close(b.h,m.h,'baseline height');
          console.log(name,lang,'size before/after',b.w,b.h,m.w,m.h);
          await before.page.locator('#practice-loop-board').screenshot({path:path.join(output,`${name}-${lang}-before.png`)});
          await before.page.close();
        }
        for(const id of ['practice-board-mode','practice-left-hand','round-loop-toggle','round-to-plus','round-from-plus','round-precount-toggle']){
          await page.locator('#'+id).click();
        }
        const active=await page.evaluate(()=>play12Playback.roundBoard.controlState());
        assert.equal(active.loop,true);assert.equal(active.precount,true);
        assert.equal(active.from,2);assert.equal(active.to,2);
        same(m.top,(await measure(page)).top,'top state');
        same(m.lower,(await measure(page)).lower,'bottom state');
        await page.locator('#round-precount-toggle').click();
        await page.locator('#round-range-reset').click();
        const position=await page.evaluate(()=>{
          const p=play12Playback;
          p.pauseImmediate(p.rounds[104].start);
          return p.roundBoard.controlState();
        });
        assert.equal(position.from,105);assert.equal(position.to,105);
        same(m.group,(await measure(page)).group,'three-digit rounds');
        await page.locator('#practice-board-mode').click();
        await page.locator('#play').evaluate(b=>b.click());
        await page.waitForFunction(()=>play12Playback.clock.running&&play12Playback.clock.position>104.05);
        const during=await measure(page);
        close(during.playline.cx,m.playline.cx,'stationary Playline');
        assert.deepEqual(errors,[]);
        pair.push(m);results.push({name,lang,geometry:m,controls:active,threeDigits:position});
        await page.close();
      }
      const fixed=m=>({w:m.w,h:m.h,top:m.top,lower:m.lower,group:m.group,timeline:m.timeline,playline:m.playline});
      same(fixed(pair[0]),fixed(pair[1]),name+' RU/EN');
    }
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
