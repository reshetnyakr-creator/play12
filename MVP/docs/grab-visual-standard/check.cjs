const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8770';
const output = process.env.PLAY12_TEST_OUTPUT_DIR || path.join(__dirname, 'screenshots');
const q = x => String(x).split('/').map(Number).reduce((a,b)=>a/b);
const close = (a,b) => assert(Math.abs(a-b)<1e-6,`${a} vs ${b}`);

function polyrhythm(leftThirds) {
  function voice(staff,thirds) {
    return Array.from({length:thirds?3:2},(_,i)=>`<note><pitch><step>${'CDE'[i]}</step><octave>${staff===1?5:3}</octave></pitch><duration>${thirds?2:3}</duration><voice>${staff}</voice><staff>${staff}</staff></note>`).join('');
  }
  return `<score-partwise><work><work-title>Polyrhythm ${leftThirds?'3:2':'2:3'}</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${Array.from({length:32},(_,i)=>`<measure number="${i+1}"><attributes><divisions>6</divisions><time><beats>1</beats><beat-type>4</beat-type></time><staves>2</staves></attributes>${voice(1,!leftThirds)}<backup><duration>6</duration></backup>${voice(2,leftThirds)}</measure>`).join('')}</part></score-partwise>`;
}

(async()=>{
  fs.mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--no-sandbox']});
  try {
    const fixtures=[
      ['no-surprises',fs.readFileSync(process.argv[2],'utf8'),47],
      ['interstellar',fs.readFileSync(process.argv[3],'utf8'),42],
      ['left-binary',polyrhythm(false),1],['left-ternary',polyrhythm(true),1]
    ];
    const report=[];
    for(const [name,xml,index] of fixtures) {
      const page=await browser.newPage({viewport:{width:1440,height:900}});
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await page.goto(origin+'/ru/MVP/main/');
      await page.waitForFunction(()=>window.Play12MainData);
      const count=await page.evaluate(async ({name,xml,index})=>{
        const layout={};
        const source=new DOMParser().parseFromString(xml,'text/xml');
        const parts=[...source.querySelectorAll('score-partwise > part')];
        for(const [i,part] of parts.entries()){
          const id=part.getAttribute('id'), multiple=part.querySelector('note > staff')!=null;
          if(multiple){layout[id+':1']='R';layout[id+':2']='L';}
          else layout[id]=i===0?'R':'L';
        }
        const score=Play12Editor.importXML(xml,layout);
        // Preserve written timing. Use the source finger where present and a
        // display-only fixture finger for notes without source fingering.
        for(const e of Play12Editor.events(score))if(e.kind==='note')e.source_fingering??=2+(e.pitch.midi%3);
        await Play12Editor.Store.put({schema:'play12-editor-document/1',id:name,title:name,source:xml,
          sourceHash:await Play12Editor.hash(xml),score,run:{assignments:{}},runs:[],mode:'source',manual:{},
          history:[],cursor:0,revision:1,userId:Play12MainData.profile().userId});
        Play12MainData.activate(name,true);
        const round=score.editor.metricMap.rounds[index];
        return {...round.counts[0],pulseUnit:round.pulseUnit};
      },{name,xml,index});
      await page.goto(origin+'/ru/MVP/main/?composition='+name);
      await page.waitForFunction(()=>window.play12MainController);
      const from=q(count.start), to=from+q(count.duration);
      const seek=await page.evaluate(({from,index})=>{
        const p=play12Playback;
        const written=p.rounds[index];
        const position=written.start;
        p.pauseImmediate(position);
        return {position,offset:p.timelineOffset,delta:position+p.timelineOffset-from};
      },{from,index});
      const start=from+seek.delta,end=to+seek.delta;
      const snapshot=()=>page.evaluate(()=>JSON.stringify(play12Playback.events.map(e=>[e.id,e.start,e.duration,e.sourceMidi])));
      const notes=await snapshot(),runs=[];
      const button=page.locator('#playback-grid');
      for(const [i,zoom] of [1,2,4].entries()){
        assert.equal(await button.textContent(),'×'+zoom);
        const m=await page.evaluate(({start,end})=>{
          const p=play12Playback,svg=p.svg,base=+svg.dataset.fingerColumnWidth;
          const origin=+svg.dataset.gridOriginY;
          const lower=origin-svg.projectTime(end),upper=origin-svg.projectTime(start);
          const isInside=e=>+e.getAttribute('y')>=lower-1e-7&&+e.getAttribute('y')+ +e.getAttribute('height')<=upper+1e-7;
          const rect=e=>({x:+e.getAttribute('x'),y:+e.getAttribute('y'),w:+e.getAttribute('width'),h:+e.getAttribute('height')});
          const lanes=[...svg.querySelectorAll('.play12-cell')].filter(isInside).map(rect);
          const columns=[...svg.querySelectorAll('.play12-count-space')].filter(isInside).map(rect);
          const labels=[...svg.querySelectorAll('.play12-count')].filter(e=>+e.getAttribute('y')>=lower&&+e.getAttribute('y')<upper).map(e=>({word:e.textContent,x:+e.getAttribute('x'),y:+e.getAttribute('y'),font:parseFloat(e.style.fontSize)}));
          const blocks=[...svg.querySelectorAll('g[data-event-id]')].map(e=>{
            const n=e.querySelector('rect'),a=+e.dataset.globalStartQuarters,t=a+ +e.dataset.durationQuarters;
            return Math.abs(+n.getAttribute('height')-(svg.projectTime(t)-svg.projectTime(a)))<1e-7&&
              Math.abs(+n.getAttribute('y')-(origin-svg.projectTime(t)))<1e-7;
          });
          return {base,lower,upper,columns,labels,blocks:blocks.length>0&&blocks.every(Boolean),
            left:lanes.filter(r=>r.x===0),right:lanes.filter(r=>r.x===+svg.dataset.rightHandStart)};
        },{start,end});
        const binary=[1,2,4][i],ternary=[1,3,6][i];
        const left=name==='interstellar'||name==='left-ternary'?ternary:binary;
        const right=name==='interstellar'||name==='left-binary'?ternary:binary;
        const height=m.base*8.67/8*Math.max(left,right);
        close(m.upper-m.lower,height);
        assert.equal(m.left.length,left);
        assert.equal(m.right.length,right);
        for(const group of [m.left,m.right])for(const row of group)close(row.h,height/group.length);
        const split=left!==right;
        const allSides=split?[left,right]:[left];
        const columnWidth=m.base*26/8/allSides.length;
        let last=0;
        for(const slots of allSides){
          const expected=({1:['РАЗ'],2:['РАЗ','И'],3:['РАЗ','И','А'],4:['РАЗ','И','И','А'],6:['РАЗ','И','А']})[slots];
          const cells=m.columns.slice(last,last+expected.length),labels=m.labels.slice(last,last+expected.length);
          assert.deepEqual(labels.map(l=>l.word),expected);
          cells.forEach((cell,j)=>{
            close(cell.w,columnWidth);
            close(cell.h,height/expected.length);
            close(labels[j].y,cell.y+cell.h/2);
            assert.equal(labels[j].font,j===0?9:7);
          });
          last+=expected.length;
        }
        assert.equal(m.columns.length,last);
        assert(m.blocks);
        assert.equal(await snapshot(),notes);
        await page.locator('#playback-stage').screenshot({path:path.join(output,`${name}-x${zoom}.png`)});
        runs.push({zoom,left,right,countCells:m.columns.length,width:m.base,height,labels:m.labels.map(l=>l.word)});
        await button.click();
      }
      assert.equal(await button.textContent(),'×1');
      assert.equal(await page.evaluate(()=>play12Playback.clock.position),seek.position);
      await page.evaluate(()=>{
        const p=play12Playback;
        p.countInInput.checked=false;
        p.setUserBpm(80,false);
        p.loopStartInput.value=String(p.rounds.findIndex(r=>Math.abs(r.start-p.clock.position)<1e-8)+1);
        p.loopEndInput.value=String(p.rounds.length);
        p.loopInput.checked=true;
      });
      await page.locator('#play').click();
      await page.waitForFunction(()=>play12Playback.clock.running&&play12Playback.audioContext.state==='running');
      const transport=await page.evaluate(()=>{const p=play12Playback;window.gridAcceptanceAudio=p.audio;window.gridAcceptanceEvents=p.events;return {q:p.clock.position,bpm:p.clock.bpm,range:[p.loopStartInput.value,p.loopEndInput.value]};});
      await button.click();
      await page.waitForFunction(q=>play12Playback.clock.running&&play12Playback.clock.position>q+.01,transport.q);
      assert(await page.evaluate(({bpm,range})=>{const p=play12Playback;return p.audio===window.gridAcceptanceAudio&&p.events===window.gridAcceptanceEvents&&p.clock.bpm===bpm&&p.loopInput.checked&&p.loopStartInput.value===range[0]&&p.loopEndInput.value===range[1];},transport));
      assert.deepEqual(errors,[]);
      report.push({name,runs,playbackContinued:true});
      await page.close();
      console.log(name,runs);
    }
    fs.writeFileSync(path.join(output,'measurements.json'),JSON.stringify(report,null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
