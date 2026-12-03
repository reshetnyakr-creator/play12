const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../../..');
const output = path.join(__dirname, 'evidence');

function fixture(beats, type, variant) {
  const pitched = (duration, tail = '', pitch = 'C') => '<note><pitch><step>'+pitch+'</step><octave>4</octave></pitch><duration>'+duration+'</duration><voice>1</voice>'+tail+'</note>';
  const duration = beats * 960 / type;
  let notes = pitched(duration);
  if (variant === 'rest') notes = '<note><rest measure="yes"/><duration>'+duration+'</duration></note>';
  if (variant === 'empty') notes = '';
  if (variant === 'quarters') notes = Array.from({length:duration/120},()=>pitched(120)).join('');
  if (variant === 'sixteenths') notes = Array.from({length:duration/60},()=>pitched(60)).join('');
  if (variant === 'mixed') notes = [60,60,80,40,120,duration-360].filter(d=>d>0).map(d=>pitched(d)).join('');
  if (variant === 'thirds') notes = Array.from({length:duration/80},()=>pitched(80,'<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>')).join('');
  if (variant === 'pickup') notes = pitched(60);
  if (variant === 'fermata') notes = pitched(240,'<notations><fermata/></notations>')+pitched(duration-240);
  if (variant === 'voices') notes += '<backup><duration>'+duration+'</duration></backup><note><pitch><step>E</step><octave>3</octave></pitch><duration>'+duration+'</duration><voice>2</voice></note>';
  if (variant === 'hybrid') notes = [80,80,80,120,120,duration-480].map(d=>pitched(d)).join('').replace('<duration>80</duration>','<duration>60</duration>').replace('<duration>80</duration>','<duration>20</duration>').replace('<duration>80</duration>','<duration>160</duration>');
  if (variant === 'compound-binary') notes = [180,180,duration-360].map(d=>pitched(d)).join('');
  if (variant === 'dotted') notes = [360,420,duration-780].map(d=>pitched(d)).join('');
  if (variant === 'short') notes = [30,15,15,duration-60].map(d=>pitched(d)).join('');
  if (variant === 'grace') notes = '<note><grace/><pitch><step>D</step><octave>4</octave></pitch></note>'+notes;
  if (variant === 'tempo') notes = '<direction><sound tempo="70"/></direction>'+pitched(240)+'<direction><sound tempo="130"/></direction>'+pitched(duration-240);
  if (variant === 'chord') notes += pitched(duration,'','G').replace('<note>','<note><chord/>');
  if (variant === 'nested-proxy') notes = [16,32,48,duration-96].map(d=>pitched(d,'<time-modification><actual-notes>15</actual-notes><normal-notes>8</normal-notes></time-modification>')).join('');
  if (variant === 'tie') notes = pitched(duration,'<tie type="start"/><notations><tied type="start"/></notations>');
  if (variant === 'syncopation') notes = '<note><rest/><duration>120</duration></note>'+pitched(360)+pitched(duration-480);
  if (['polyrhythm','polyrhythm-four'].includes(variant)) notes = [80,80,80,duration-240].map(d=>pitched(d)).join('')+'<backup><duration>'+duration+'</duration></backup>'+(variant==='polyrhythm-four'?[60,60,60,60,duration-240]:[120,120,duration-240]).map(d=>pitched(d,'<staff>2</staff>','E').replace('<voice>1','<voice>2')).join('');
  const time = variant==='free'?'<senza-misura/>':variant === 'groups' ? '<beats>2+3</beats><beat-type>8</beat-type>' : '<beats>'+beats+'</beats><beat-type>'+type+'</beat-type>';
  return '<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"'+(variant==='pickup'?' implicit="yes"':'')+'><attributes><divisions>240</divisions><time>'+time+'</time></attributes>'+notes+'</measure>'+(['rest','empty','meter-change','tie','short-final'].includes(variant)?'<measure number="2"'+(variant==='short-final'?' implicit="yes"':'')+'>'+(variant==='meter-change'?'<attributes><time><beats>6</beats><beat-type>8</beat-type></time></attributes>':'')+pitched(variant==='meter-change'?720:variant==='short-final'?60:duration,variant==='tie'?'<tie type="stop"/><notations><tied type="stop"/></notations>':'')+'</measure>':'')+'</part></score-partwise>';
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined,args:['--no-sandbox']});
  try {
    const page = await browser.newPage({ viewport:{width:1440,height:900} });
    await page.setContent('<style>body{margin:12px;font:14px sans-serif} svg{display:block} .play12-cell,.play12-count-space{stroke:#dedcd9;stroke-width:.4} .play12-count{font:10px sans-serif;fill:#111}</style><main></main>');
    for (const script of ['editor/mxl.js','editor/core.js','renderer/play12-renderer.js']) await page.addScriptTag({path:path.join(root,'MVP',script)});
    const inputs = [[2,4],[3,4],[4,4],[2,2],[3,8],[4,8],[6,8],[9,8],[12,8],[6,16],[5,4],[5,8],[7,8],[7,4]].flatMap(([b,t])=>['rest','long','sixteenths'].map(v=>({name:b+'/'+t+' '+v,xml:fixture(b,t,v)})));
    for (const v of ['empty','quarters','mixed','thirds','pickup','fermata','voices','groups','hybrid','compound-binary','dotted','short','grace','tempo','chord','nested-proxy','meter-change','short-final','tie','syncopation','polyrhythm','polyrhythm-four','free']) inputs.push({name:'contrast '+v,xml:fixture(v==='groups'?5:v==='compound-binary'?6:4,['groups','compound-binary'].includes(v)?8:4,v)});
    for (const f of process.argv.slice(2)) {
      const bytes=fs.readFileSync(f);
      inputs.push({name:path.basename(f),bytes:bytes.toString('base64'),sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
    }
    inputs.push(...['missing','invalid','insufficient'].map(legacy=>({name:'legacy '+legacy,legacy,xml:fixture(4,4,'long')})));
    inputs.push({name:'legacy pickup',legacy:'missing',xml:fixture(4,4,'pickup')});
    inputs.push({name:'dense 521',xml:fixture(4,4,'long').replace('<divisions>240</divisions>','<divisions>521</divisions>')
      .replace('<duration>960</duration>','<duration>1</duration></note><note><pitch><step>D</step><octave>4</octave></pitch><duration>2083</duration>')});
    const report=[];
    for (const input of inputs) {
      try {
        const profile = await page.evaluate(async ({name,xml,bytes,legacy})=>{
          if (!xml) xml=await Play12MXL.read(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name));
          const score=Play12Editor.importXML(xml,{'P1:1':'R','P1:2':'L'});
          const rounds=score.editor.metricMap.rounds;
          if(legacy==='missing') delete score.editor.metricMap;
          if(legacy==='invalid') {score.editor.metricMap.rounds=[];delete score.editor.rounds[0].startQ;}
          if(legacy==='insufficient') {delete score.editor.metricMap;delete score.editor.rounds[0].startQ;}
          const pre=JSON.stringify(score);
          const q = value => String(value).split('/').map(Number).reduce((a,b)=>a/b);
          const runs=[];
          let referenceNotes=null;
          // Independent oracle: try every candidate row count, accepting the
          // first for which all rational written boundaries land on integers.
          const rational=value=>{
            const [n,d='1']=String(value).split('/');
            return [BigInt(n),BigInt(d)];
          };
          const points=score.score.parts.flatMap(p=>p.measures.flatMap(m=>m.events.flatMap(e=>{
            if(e.grace)return [];
            const [n,d]=rational(e.editor_onset_q),[a,b]=rational(e.duration_quarters);
            return [[n,d],[n*b+a*d,d*b]];
          }))).sort((a,b)=>Number(a[0])/Number(a[1])-Number(b[0])/Number(b[1]));
          const fermatas=(score.editor.fermataTimeline?.holds??[]).map(h=>q(h.q));
          const minimumRows=(c,r,zoom,cursor)=>{
            const [n,d]=rational(c.start),[p,u]=rational(r.pulseUnit);
            const base=(r.defaultSubdivisions===3?3:1)*zoom;
            const local=[];
            while(cursor.index<points.length){
              const [a,b]=points[cursor.index];
              const relative=(a*d-n*b)*u, denominator=b*d*p;
              if(relative>=denominator)break;
              if(relative>0n)local.push([relative,denominator]);
              cursor.index++;
            }
            for(let candidate=base;candidate<=512;candidate+=base){
              if(local.every(([x,y])=>x*BigInt(candidate)%y===0n))return candidate;
            }
            return null;
          };
          window.auditFragments ||= {};
          for (const lang of ['ru','en']) for (const zoom of [1,2,4]) {
            const svg=Play12Renderer.render(score,document.querySelector('main'),{measureCount:rounds.length,gridResolution:'1/'+(4*zoom),editorTimeline:true,grabMetricDetail:true,zeroNote:score.play12.zero_pitch_class,countAnd:lang==='ru'?'И':'AND',candidatePreview:false,unassignedDisplay:true,wrapCycles:true,roundMarkerPlacement:'right-top'});
            const origin=Number(svg.dataset.gridOriginY), scale=Number(svg.dataset.cellHeight)*zoom;
            const attrs=(el,...names)=>names.map(n=>Number(el.getAttribute(n)));
            const cells=[...svg.querySelectorAll('.play12-count-space')].map(e=>{ const [y,h]=attrs(e,'y','height'); return {start:(origin-y-h)/scale,end:(origin-y)/scale,y,h}; }).sort((a,b)=>a.start-b.start);
            const labels=[...svg.querySelectorAll('.play12-count')].map(e=>({q:(origin-attrs(e,'y')[0])/scale,text:e.textContent})).sort((a,b)=>a.q-b.q);
            if((name==='legacy pickup'||name==='contrast pickup')&&labels.some(l=>l.text==='РАЗ'||l.text==='ONE'))throw Error('False initial count in pickup');
            const lanes=new Map();
            for (const el of svg.querySelectorAll('.play12-cell')) {const key=attrs(el,'y','height').join('/');lanes.set(key,(lanes.get(key)||0)+1);}
            const holds=[...svg.querySelectorAll('.play12-grab-hold')].map(e=>({start:Number(e.dataset.holdStart),end:Number(e.dataset.holdEnd)}));
            const intervals=[...cells,...holds].sort((a,b)=>a.start-b.start);
            const gap=name==='dense 521'?0:intervals.slice(1).filter((c,i)=>Math.abs(c.start-intervals[i].end)>1e-8).length;
            if(name==='dense 521'){
              const pattern=svg.querySelector('pattern');
              const expected=1/(521*zoom)*scale;
              if(svg.dataset.grabDenseGrid!=='true'||!pattern||Math.abs(Number(pattern.getAttribute('height'))-expected)>1e-8)
                throw Error('Dense pattern does not retain exact cell period');
            }
            const waves=svg.querySelectorAll('.play12-grab-hold-wave').length;
            if(holds.length!==waves)throw Error('Fermata interval without waveform');
            if((score.editor.fermataTimeline?.holds?.length??0)!==holds.length) throw Error('Fermata interval missing');
            const sameLanes=cells.every(c=>lanes.get([c.y,c.h].join('/'))===10);
            let cellIndex=0, labelIndex=0;
            const cursor={index:0};
            let auditedPulses=0, skippedPulses=0;
            const noteTiming=[...svg.querySelectorAll('[data-event-id]')].map(e=>['data-event-id','data-midi','data-global-start-quarters','data-duration-quarters','data-finger'].map(k=>e.getAttribute(k)));
            referenceNotes ??= JSON.stringify(noteTiming);
            const noteGeometryErrors=[];
            for(const group of svg.querySelectorAll('[data-event-id]')){
              const rect=group.querySelector('rect');
              const [y,h]=attrs(rect,'y','height');
              const start=(origin-y-h)/scale,end=(origin-y)/scale;
              const onset=Number(group.dataset.globalStartQuarters), duration=Number(group.dataset.durationQuarters);
              if(Math.abs(start-onset)>1e-8||Math.abs(end-onset-duration)>1e-8)noteGeometryErrors.push(group.dataset.eventId);
            }
            const labelErrors=[];
            const checks = rounds.map((r,index)=>{
              const counts=r.counts.filter(c=>c.pulse&&Math.abs(q(c.duration)-q(r.pulseUnit))<1e-8);
              const mismatches=[];
              for (const c of counts) {
                const expected=minimumRows(c,r,zoom,cursor);
                const onset=q(c.start),release=onset+q(c.duration);
                if(expected===null||fermatas.some(h=>h>onset&&h<=release)){skippedPulses++;continue;}
                const shift=(score.editor.fermataTimeline?.holds??[]).filter(h=>q(h.q)<=onset).reduce((total,h)=>total+q(h.extra),0);
                const start=onset+shift,end=release+shift;
                auditedPulses++;
                while(cellIndex<cells.length&&cells[cellIndex].start<start-1e-8)cellIndex++;
                while(labelIndex<labels.length&&labels[labelIndex].q<start)labelIndex++;
                const within=[];
                const words=[], positions=[];
                while(cellIndex<cells.length&&cells[cellIndex].end<=end+1e-8)within.push(cells[cellIndex++]);
                while(labelIndex<labels.length&&labels[labelIndex].q<end){
                  positions.push((labels[labelIndex].q-start)/(end-start));
                  words.push(labels[labelIndex++].text);
                }
                if(zoom<=4&&r.defaultSubdivisions!==3&&/^(3\/8|4\/4) long$/.test(name)){
                  const beat=(lang==='ru'?['РАЗ','ДВА','ТРИ','ЧЕ']:['ONE','TWO','THREE','FOUR'])[c.index];
                  const expectedWords=(lang==='ru'?{1:[beat],2:[beat,'И'],4:[beat,'И','И','А']}:{1:[beat],2:[beat,'AND'],4:[beat,'E','AND','A']})[zoom];
                  if(JSON.stringify(words)!==JSON.stringify(expectedWords)||positions.some((pos,i)=>Math.abs(pos-(i+.5)/zoom)>1e-8)) labelErrors.push({round:index+1,count:c.index+1,words,positions,expectedWords});
                }
                if(within.length!==expected||within.some((x,i)=>Math.abs(x.start-(start+i*q(r.pulseUnit)/expected))>1e-8||Math.abs(x.end-(start+(i+1)*q(r.pulseUnit)/expected))>1e-8)) mismatches.push({count:c.index+1,expected,actual:within.map(x=>Number((x.end-x.start).toFixed(8))),words});
              }
              return {round:index+1,meter:r.meter,start:r.start,end:r.end,mismatches,counts: (/^contrast polyrhythm/.test(name)||/interstellar/i.test(name)&&index>=42&&index<=44) ? counts.map(c=>({index:c.index+1,start:c.start,rows:cells.filter(x=>x.start>=q(c.start)-1e-8&&x.end<=q(c.start)+q(c.duration)+1e-8).length})) : undefined};
            });
            runs.push({lang,zoom,cells:cells.length,labels:labels.length,gap,holds,waves,mode:svg.dataset.grabMetricMode,reason:svg.dataset.grabMetricReason,baseLimit:svg.dataset.grabBaseLimit,auditedPulses,skippedPulses,dense:svg.dataset.grabDenseGrid==='true',noteGeometryErrors,noteCount:noteTiming.length,noteTimingStable:JSON.stringify(noteTiming)===referenceNotes,labelErrors,sameLanes,failingRounds:checks.filter(r=>r.mismatches.length).length,example:checks.find(r=>r.mismatches.length),interstellar:/interstellar/i.test(name)?checks.slice(42,45):/^contrast polyrhythm/.test(name)?checks:undefined});
            if((/interstellar/i.test(name)||name==='contrast fermata')&&lang==='ru'){
              const isFermata=name==='contrast fermata';
              const round=rounds[isFermata?0:43];
              const y=origin-(q(round.end)+(isFermata?holds[0].end-holds[0].start:0))*scale;
              const view=svg.getAttribute('viewBox').split(' ');
              svg.setAttribute('viewBox',[view[0],y,view[2],(q(round.end)-q(round.start)+(isFermata?holds[0].end-holds[0].start:0))*scale].join(' '));
              svg.style.width='380px';
              svg.style.height='680px';
              const issue=isFermata?'Отдельный интервал удержания':checks[43].counts.map(d=>'Доля '+d.index+': '+d.rows+' рядов').join(' · ')+ '<br>'+checks[43].mismatches.map(d=>'Доля '+d.count+': '+d.actual.join(' / ')+' q — '+d.words.join(' · ')).join('<br>');
              window.auditFragments[(isFermata?'fermata-':'interstellar-')+zoom]='<h2>'+(isFermata?'Фермата':'Interstellar · раунд 44')+' · Grab ×'+zoom+'</h2><p>'+issue+'</p>'+svg.outerHTML;
            }
            svg.remove();
          }
          return {rounds:rounds.length,meters:[...new Set(rounds.map(r=>r.meter.beats+'/'+r.meter.beatType))],holds:score.editor.fermataTimeline?.holds?.length??0,scoreUnchanged:pre===JSON.stringify(score),runs};
        },input);
        report.push({name:input.name,sha256:input.sha256,...profile});
        console.log(input.name, profile.rounds, profile.runs.map(r=>r.failingRounds).join('/'));
      } catch(error) {report.push({name:input.name,error:String(error)});console.error(input.name,String(error));}
    }
    fs.mkdirSync(output,{recursive:true});
    for(const name of ['interstellar','fermata'])for(const zoom of [1,2,4]){
      const fragment=await page.evaluate(k=>window.auditFragments?.[k],name+'-'+zoom);
      if(!fragment)continue;
      await page.locator('main').evaluate((main,html)=>{main.innerHTML=html;main.style.width='760px';},fragment);
      await page.locator('main').screenshot({path:path.join(output,name+'-x'+zoom+'.png')});
    }
    fs.writeFileSync(path.join(output,'measurements.json'),JSON.stringify(report,null,2));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
