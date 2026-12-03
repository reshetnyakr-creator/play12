const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8770';
const previous=process.env.PLAY12_TEST_BASELINE_URL;
const out=process.env.PLAY12_TEST_OUTPUT_DIR||path.join(__dirname,'screenshots');
const ranges=[[21,108],[36,96],[40,88],[48,84],[52,76],[49,85],[53,77],[46,83],[25,73]];
fs.mkdirSync(out,{recursive:true});

async function load(browser,base,lang,device){
  const page=await browser.newPage(device);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const url=base+(lang==='ru'?'/ru':'')+'/MVP/main/';
  await page.goto(url);
  await page.waitForFunction(()=>window.Play12MainData);
  await page.evaluate(async ()=>{
    const xml=await fetch('/MVP/tests/fixtures/piano-workspace.musicxml').then(r=>r.text());
    const score=Play12Editor.importXML(xml);
    const id='cards-check';
    await Play12Editor.Store.put({schema:'play12-editor-document/1',id,title:'Play12',source:xml,
      sourceHash:await Play12Editor.hash(xml),score,run:{assignments:{}},runs:[],mode:'source',manual:{},
      history:[],cursor:0,revision:1,userId:Play12MainData.profile().userId});
    Play12MainData.activate(id,true);
  });
  await page.goto(url+'?composition=cards-check');
  await page.waitForFunction(()=>window.play12MainController&&play12Playback.pianoView.keys.size>0);
  return {page,errors};
}

async function set(page,zero,range){
  await page.evaluate(({zero,range})=>{
    const piano=play12Playback.pianoView;
    if(range)piano.setWorkspaceKeyboard('desktop',{min:range[0],max:range[1]});
    piano.setZeroMidi(zero);
  },{zero,range});
  await page.waitForFunction(z=>play12Playback.pianoView.zeroMidi===z&&play12Playback.pianoView.keys.size>0,zero);
}

async function metrics(page){
  return page.evaluate(()=>{
    const piano=play12Playback.pianoView,svg=piano.svg,colors=piano.colors,zero=piano.zeroMidi;
    const groups=[...svg.querySelectorAll('.piano-card-module')],keys=[...piano.keys];
    const fail=[];
    const cover=[];
    const used=new Set();
    const expected=keys.map(([midi])=>midi).filter(midi=>piano.visualWindow||(midi>=zero&&midi<zero+colors.length*12));
    if(JSON.stringify(groups.map(g=>+g.dataset.cardMidi))!==JSON.stringify(expected))fail.push(['card MIDI range']);
    const graphic=piano.cardTheme.modules.cards;
    const crop=piano.cropLeft+piano.cropWidth;
    const bbox=node=>{
      const r=node.getBBox();
      const relative=svg.getScreenCTM().inverse().multiply(node.getScreenCTM());
      return [new DOMPoint(r.x,r.y).matrixTransform(relative),new DOMPoint(r.x+r.width,r.y+r.height).matrixTransform(relative)];
    };
    const close=(a,b)=>Math.abs(a-b)<2e-4;
    let scale;
    const seen=new Set(),pairs=new Set();
    const geometry=[...piano.keyAnchors].map(([m,k])=>[m,k.left,k.right,k.top,k.bottom]);
    for(const node of groups){
      const midi=+node.dataset.cardMidi;
      const key=piano.keyAnchors.get(midi),previous=piano.keyAnchors.get(midi-1),next=piano.keyAnchors.get(midi+1);
      const left=Math.max(piano.cropLeft,key.left,key.type==='white'&&previous?.type==='black'?previous.right:-Infinity);
      const right=Math.min(crop,key.right,key.type==='white'&&next?.type==='black'?next.left:Infinity);
      const offset=midi-zero,index=(offset%12+12)%12,cycle=Math.floor(offset/12);
      const symbol='0123456789XY'[index],color=colors[(cycle%colors.length+colors.length)%colors.length];
      const glyph=node.querySelector('.piano-card-glyph'),[a,b]=bbox(glyph);
      const source=graphic[symbol],currentScale=+node.dataset.scale;
      const value=fill=>fill==='#fc7b00'?color:fill;
      scale??=currentScale;
      if(seen.has(midi)||node.dataset.symbol!==symbol||node.dataset.color!==color||glyph.getAttribute('fill')!==value(source.fill)
        ||Number(glyph.getAttribute('fill-opacity'))!==source.opacity)fail.push(['mapping',midi]);
      if(!close(scale,currentScale)||!close(b.x-a.x,(source.bounds[2]-source.bounds[0])*scale)
        ||!close(b.y-a.y,(source.bounds[3]-source.bounds[1])*scale)
        ||a.x<left-1e-5||b.x>right+1e-5||a.y<0||b.y>piano.cardRegion.getBBox().height+1e-5)fail.push(['bounds',midi,a.x,b.x,left,right]);
      const cardLeft=+node.dataset.cardLeft,cardRight=+node.dataset.cardRight;
      const rects=[...node.querySelectorAll('rect')];
      if(rects.length!==source.backgrounds.length)fail.push(['background count',midi]);
      rects.forEach((rect,i)=>{
        const [start,end]=bbox(rect);
        if(!close(start.x,cardLeft)||!close(end.x,cardRight)||rect.getAttribute('fill')!==value(source.backgrounds[i].fill)
          ||Number(rect.getAttribute('fill-opacity'))!==source.backgrounds[i].opacity)fail.push(['background',midi]);
      });
      const pair=color+symbol;
      if(pairs.has(pair))fail.push(['duplicate card',midi]);
      pairs.add(pair);seen.add(midi);used.add(color);cover.push([cardLeft,cardRight]);
    }
    cover.sort((a,b)=>a[0]-b[0]).forEach(([left],i)=>{if(i>0&&!close(left,cover[i-1][1]))fail.push(['seam',i,cover[i-1][1],left]);});
    return {device:document.documentElement.dataset.deviceMode,zero,count:keys.length,geometry,fail,colors:[...used],scale};
  });
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--no-sandbox']});
  try {
    const report=[];
    const desktop={viewport:{width:1440,height:900}};
    for(const [label,device] of [['desktop',desktop],['tablet',{viewport:{width:1024,height:768},hasTouch:true,isMobile:true}],['phone',{viewport:{width:390,height:844},hasTouch:true,isMobile:true}]]){
      for(const lang of ['ru','en']){
        const {page,errors}=await load(browser,origin,lang,device);
        const chosen=label==='desktop'?ranges:[null];
        const rows=[];
        for(const range of chosen)for(let zero=21;zero<=32;zero++){
          await set(page,zero,range);
          const m=await metrics(page);
          assert.deepEqual(m.fail,[],JSON.stringify({label,lang,zero,range,m}));
          if(range)assert.equal(m.count,range[1]-range[0]+1);
          if(label==='desktop'&&range===ranges[0]){
            assert.equal(m.colors.length,7);
            if(lang==='ru')await page.locator('#piano-view').screenshot({path:path.join(out,`after-${zero}.png`)});
          }
          if(label!=='desktop'&&zero===24)await page.locator('#piano-view').screenshot({path:path.join(out,`${label}-${lang}.png`)});
          const {fail,geometry,...summary}=m;
          rows.push({range,...summary});
        }
        assert.deepEqual(errors,[]);
        report.push({label,lang,rows});
        await page.close();
      }
    }
    if(previous){
      const old=await load(browser,previous,'ru',desktop),current=await load(browser,origin,'ru',desktop);
      for(let zero=21;zero<=32;zero++){
        await set(old.page,zero,ranges[0]);
        await set(current.page,zero,ranges[0]);
        const before=await old.page.evaluate(()=>[...play12Playback.pianoView.keyAnchors].map(([m,k])=>[m,k.left,k.right,k.top,k.bottom]));
        const after=(await metrics(current.page)).geometry;
        assert.deepEqual(before,after.sort((a,b)=>a[0]-b[0]));
        await old.page.locator('#piano-view').screenshot({path:path.join(out,`before-${zero}.png`)});
      }
      assert.deepEqual(old.errors,[]);
      await old.page.close();await current.page.close();
    }
    fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(report));
    console.log(report.map(r=>[r.label,r.lang,r.rows.length]));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
