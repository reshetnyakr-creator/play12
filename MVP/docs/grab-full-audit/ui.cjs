const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8770';
const output=path.join(__dirname,'evidence');
const file=process.argv[2];
if(!file)throw Error('Pass the Interstellar MusicXML path');
const xml=fs.readFileSync(file,'utf8');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--no-sandbox']});
  try {
    const results=[];
    for(const [w,h,touch,dpr] of [[1024,768,false,1],[1440,900,false,1],[1920,1080,false,1],[1024,768,true,2],[390,844,true,2],[1440,900,false,1.25]])for(const lang of ['ru','en']){
      const page=await browser.newPage({viewport:{width:w,height:h},hasTouch:touch,deviceScaleFactor:dpr,isMobile:touch});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      const url=origin+(lang==='ru'?'/ru':'')+'/MVP/main/';
      await page.goto(url);
      await page.waitForFunction(()=>window.Play12MainData);
      await page.evaluate(async xml=>{
        const score=Play12Editor.importXML(xml);
        const id='grab-audit-interstellar';
        await Play12Editor.Store.put({schema:'play12-editor-document/1',id,title:'Interstellar · Grab audit',source:xml,sourceHash:await Play12Editor.hash(xml),score,run:{assignments:{}},runs:[],mode:'source',manual:{},history:[],cursor:0,revision:1,userId:Play12MainData.profile().userId});
        Play12MainData.activate(id,true);
      },xml);
      await page.goto(url+'?composition=grab-audit-interstellar');
      await page.waitForFunction(()=>window.play12MainController);
      const button=page.locator('#playback-grid');
      const read=()=>page.evaluate(()=>{
        const p=play12Playback;
        const svg=p.svg;
        const bounds=svg.getBoundingClientRect();
        return {level:document.getElementById('playback-grid').textContent.trim(),position:p.clock.position,running:p.clock.running,mode:document.documentElement.dataset.deviceMode,width:bounds.width,grid:svg.dataset.stepQuarters,labels:[...svg.querySelectorAll('.play12-count')].slice(0,32).map(n=>n.textContent),bpm:p.clock.bpm,loops:[p.loopStartInput?.value,p.loopEndInput?.value,p.loopInput?.checked],practice:p.practiceEnabled()};
      });
      const scoreBefore=await page.evaluate(()=>JSON.stringify(play12MainController.document));
      await page.evaluate(()=>play12Playback.pauseImmediate(129));
      const levels=[];
      for(let i=0;i<5;i++){
        levels.push(await read());
        if(i<4&&w===1440&&dpr===1)await page.locator('#playback-stage').screenshot({path:path.join(output,'main-'+lang+'-x'+[1,2,4,8][i]+'.png')});
        if(i<4)await button.evaluate(b=>b.click());
      }
      const scoreUnchanged=scoreBefore===await page.evaluate(()=>JSON.stringify(play12MainController.document));
      let transport=null;
      if(w===1440&&dpr===1){
        await page.evaluate(()=>play12Playback.clock.start());
        const runningBefore=await read();
        await button.evaluate(b=>b.click());
        const runningAfter=await read();
        await page.evaluate(()=>{play12Playback.setPracticeSettings({practiceModeEnabled:true,practiceLeftHandEnabled:true,practiceRightHandEnabled:true});play12Playback.setUserBpm(80,false);});
        const practiceBefore=await read();
        await button.evaluate(b=>b.click());
        const practiceAfter=await read();
        transport={runningBefore,runningAfter,practiceBefore,practiceAfter};
      }
      results.push({lang,w,h,touch,dpr,levels,scoreUnchanged,transport,errors});
      fs.writeFileSync(path.join(output,'ui.json'),JSON.stringify(results,null,2));
      await page.close();
      console.log(lang,w,h,dpr,levels.map(x=>x.level).join('/'),errors);
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
