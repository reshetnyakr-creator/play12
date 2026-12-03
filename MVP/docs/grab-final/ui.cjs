const fs=require('node:fs');
const assert=require('node:assert/strict');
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
      for(let i=0;i<4;i++){
        levels.push(await read());
        if(i<3&&w===1440&&dpr===1)await page.locator('#playback-stage').screenshot({path:path.join(output,'main-'+lang+'-x'+[1,2,4][i]+'.png')});
        if(i<3)await button.evaluate(b=>b.click());
      }
      const scoreUnchanged=scoreBefore===await page.evaluate(()=>JSON.stringify(play12MainController.document));
      assert(scoreUnchanged);
      assert.deepEqual(levels.map(r=>r.level),['×1','×2','×4','×1']);
      assert(levels.every(r=>r.position===levels[0].position));
      let transport=null;
      if(w===1440&&dpr===1){
        await page.evaluate(()=>{
          const p=play12Playback;
          p.loopStartInput.value='43';
          p.loopEndInput.value='45';
          p.loopInput.checked=true;
          p.setUserBpm(80,false);
          p.countInInput.checked=false;
        });
        await page.locator('#play').click();
        await page.waitForFunction(()=>play12Playback.clock.running && play12Playback.audioContext.state==='running');
        await page.evaluate(()=>{
          const p=play12Playback;
          const state={clock:p.clock,events:p.events,schedule:p.musicSchedule,audio:p.audio,stops:0};
          const stop=p.audio.stopAll.bind(p.audio);
          p.audio.stopAll=(...args)=>{state.stops++;return stop(...args);};
          window.grabAuditBefore=state;
        });
        const runningBefore=await read();
        await button.evaluate(b=>b.click());
        const runningAfter=await read();
        assert(runningBefore.running && runningAfter.running);
        assert(runningAfter.position>=runningBefore.position);
        assert.deepEqual(runningAfter.loops,runningBefore.loops);
        assert.equal(runningAfter.bpm,runningBefore.bpm);
        assert(await page.evaluate(()=>{
          const p=play12Playback, before=window.grabAuditBefore;
          return p.clock===before.clock&&p.events===before.events&&p.musicSchedule===before.schedule&&p.audio===before.audio&&before.stops===0;
        }));
        await page.waitForFunction(position=>play12Playback.clock.position>position+.025,runningBefore.position);
        await page.evaluate(()=>play12Playback.pauseImmediate(129));
        await page.evaluate(()=>{play12Playback.setPracticeSettings({practiceModeEnabled:true,practiceLeftHandEnabled:true,practiceRightHandEnabled:true});play12Playback.setUserBpm(80,false);});
        const practiceState=()=>page.evaluate(()=>{
          const p=play12Playback;
          return {progress:p.practiceEvents.map(e=>e.completed),left:p.practiceLeftHandInput?.checked,
            right:p.practiceRightHandInput?.checked,pressed:[...p.completedEmptyPracticeRounds]};
        });
        const progressBefore=await practiceState();
        const practiceBefore=await read();
        await button.evaluate(b=>b.click());
        const practiceAfter=await read();
        assert.deepEqual(await practiceState(),progressBefore);
        assert(practiceBefore.practice && practiceAfter.practice);
        assert.deepEqual(practiceAfter.loops,practiceBefore.loops);
        assert.equal(practiceAfter.position,practiceBefore.position);
        transport={runningBefore,runningAfter,practiceBefore,practiceAfter,practiceProgressUnchanged:true};
      }
      assert.deepEqual(errors,[]);
      results.push({lang,w,h,touch,dpr,levels,scoreUnchanged,transport,errors});
      fs.writeFileSync(path.join(output,'ui.json'),JSON.stringify(results,null,2));
      await page.close();
      console.log(lang,w,h,dpr,levels.map(x=>x.level).join('/'),errors);
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
