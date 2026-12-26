import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';

const [origin,output]=process.argv.slice(2);
const {chromium,webkit}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const portable=process.env.CHROMIUM_MODULE?(await import(process.env.CHROMIUM_MODULE)).default:null;
const engine=process.env.PLAY12_WEBKIT==='1'?webkit:chromium;
const browser=await engine.launch(engine===chromium&&portable?{executablePath:await portable.executablePath(),args:portable.args}:{});
const manifest=JSON.parse(readFileSync(new URL('./corpus/manifest.json',import.meta.url)));
const root=origin+'/MVP/experimental/fingering-review/';
mkdirSync(output,{recursive:true});
try{
  const c=await browser.newContext({viewport:{width:1440,height:1040},acceptDownloads:true});
  await c.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
  const page=await c.newPage(),errors=[],workers=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('worker',worker=>workers.push(worker.url()));
  function frame(p=page){return p.frameLocator('#field');}
  const fieldReady=async(p=page)=>{
    await frame(p).locator('#play12-score svg').waitFor({timeout:95000});
    assert(await frame(p).locator('#play12-score g[data-event-id]').count()>0);
  };
  await page.goto(root,{waitUntil:'domcontentloaded',timeout:65000});
  await fieldReady();
  console.log('PASS native Play12 field loads from the stock main route');
  const box=await page.locator('#field').boundingBox();
  const metrics=async locator=>locator.evaluate(svg=>({
    viewBox:svg.getAttribute('viewBox'), noteFieldWidth:svg.dataset.noteFieldWidth, column:svg.dataset.fingerColumnWidth,
    events:Array.from(svg.querySelectorAll('g[data-event-id]'),g=>({id:g.dataset.eventId,finger:g.dataset.finger,
      x:g.querySelector('rect')?.getAttribute('x'),y:g.querySelector('rect')?.getAttribute('y'),
      fill:g.querySelector('rect')?.getAttribute('fill'),color:g.querySelector('rect')?.getAttribute('stroke')}))
  }));
  const bare=await c.newPage();
  await bare.setViewportSize({width:Math.floor(box.width)-2,height:Math.floor(box.height)-2});
  const nativeUrl=await page.locator('#field').getAttribute('src');
  await bare.goto(origin+nativeUrl,{waitUntil:'domcontentloaded',timeout:65000});
  await bare.locator('#play12-score svg').waitFor();
  assert.deepEqual(await metrics(frame().locator('#play12-score svg')),await metrics(bare.locator('#play12-score svg')));
  async function capture(subject,locator,path){
    await subject.bringToFront();
    const rect=await locator.boundingBox();
    assert(rect,'Screenshot target has no bounds');
    const vp=subject.viewportSize();
    const x=Math.max(0,rect.x), y=Math.max(0,rect.y);
    const clip={x,y,width:Math.floor(Math.min(rect.x+rect.width,vp.width)-x),
      height:Math.floor(Math.min(rect.y+rect.height,vp.height)-y)};
    assert(clip.width>0&&clip.height>0,'Screenshot target is outside the viewport');
    await subject.screenshot({path:join(output,path),clip,animations:'disabled',timeout:15000});
  }
  if(process.env.PLAY12_SCREENSHOTS!=='0'){
  await capture(bare,bare.locator('#playback-stage'),'field-original.png');
  await capture(bare,bare.locator('#piano-view'),'keyboard-original.png');
  await capture(page,frame().locator('#playback-stage'),'field-review.png');
  await capture(page,frame().locator('#piano-view'),'keyboard-review.png');
  }
  console.log('PASS identical note geometry, notation fills and fingers with overlays disabled');
  const sourceData=await frame().locator('g[data-event-id]').first().getAttribute('data-event-id');
  await frame().locator('g[data-event-id]').first().press('Enter');
  const id=await page.locator('#attack').inputValue();
  const original=await frame().locator('g[data-event-id="'+sourceData+'"]').getAttribute('data-finger');
  const finger=original==='5'?'4':'5';
  await page.locator('#scope').selectOption('attack');
  await page.locator('#fingers button').filter({hasText:new RegExp('^'+finger+'$')}).click();
  assert.equal(await frame().locator('g[data-event-id="'+sourceData+'"]').getAttribute('data-finger'),finger);
  assert.equal(await page.locator('#version').inputValue(),'expert');
  await page.locator('#version').selectOption('original');
  assert.equal(await frame().locator('g[data-event-id="'+sourceData+'"]').getAttribute('data-finger'),original);
  await page.locator('#scope').selectOption('range');
  await page.locator('#end').selectOption({index:3});
  await page.locator('#physical').selectOption('Исполнимо, но неудобно');
  await page.locator('#pedagogy').selectOption('Целесообразно');
  await page.locator('#comment').fill('Демонстрационная оценка для браузерной проверки.');
  await page.locator('#checked').check();
  await page.locator('#assessment button').click();
  const download=page.waitForEvent('download');
  await page.locator('#export').click();
  const example=JSON.parse(readFileSync(await (await download).path(),'utf8'));
  assert.equal(example.review.fingers[id],Number(finger));
  assert(example.statistics.reviewed>1);
  assert.equal(example.review.reviews[0].physical,'Исполнимо, но неудобно');
  assert.equal(example.review.reviews[0].pedagogy,'Целесообразно');
  const cleanExample=join(output,'Play12-Fingering-Review-example.json');
  writeFileSync(cleanExample,JSON.stringify(example,null,2));
  await page.reload({waitUntil:'domcontentloaded',timeout:65000});await fieldReady();
  await page.locator('#version').selectOption('expert');
  assert.equal(await frame().locator('g[data-event-id="'+sourceData+'"]').getAttribute('data-finger'),finger);
  await page.locator('#import').setInputFiles(cleanExample);
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('изменения сохранены'));
  await page.locator('#attack').selectOption(id);
  await page.locator('#reset').click();
  assert.equal(await frame().locator('g[data-event-id="'+sourceData+'"]').getAttribute('data-finger'),original);
  await page.locator('#undo').click();
  assert.equal(await frame().locator('g[data-event-id="'+sourceData+'"]').getAttribute('data-finger'),finger);
  console.log('PASS isolated edit, fragment assessment, save, reload, export, reimport, restore and undo');
  for(const layer of ['PP','MS','TR','Comfort','SE','Review']){
    await page.locator('#layer-'+layer).check();
    const meta=await page.locator('#layer-'+layer).isChecked();
    assert(meta);
  }
  assert(await frame().locator('.layer-PP').count()>0);
  assert(await frame().locator('.layer-MS').count()>0);
  assert(await frame().locator('.layer-Comfort').count()>0);
  assert(await frame().locator('.layer-Review').count()>0);
  await page.locator('#layer-MS').uncheck();
  assert.equal(await frame().locator('.layer-MS').count(),0);
  assert(await frame().locator('.layer-PP').count()>0);
  await page.locator('#layer-FE').uncheck();
  assert.equal(await frame().locator('g[data-event-id="'+sourceData+'"]').getAttribute('data-finger'),'');
  await page.locator('#layer-FE').check();
  await page.locator('#layer-Play12').uncheck();
  assert.equal(await frame().locator('body').evaluate(body=>body.classList.contains('review-hide-play12')),true);
  await page.locator('#layer-Play12').check();
  await frame().locator('#play').click({force:true});
  await page.waitForFunction(()=>document.querySelector('#field').contentWindow.play12Playback.clock.running);
  await frame().locator('#pause').click({force:true});
  console.log('PASS layer isolation and native playback start/pause');
  for(const piece of manifest){
    await page.locator('#composition').selectOption(piece.id);
    await page.waitForFunction(title=>document.querySelector('#status').textContent.startsWith(title+' ·')&&
      document.querySelector('#status').textContent.includes('атак'),piece.title,{timeout:110000}).catch(async error=>{console.error(piece.title,await page.locator('#status').textContent(),errors);throw error;});
    await fieldReady();
    assert.equal(await page.locator('#attack option').count(),piece.count);
    console.log('PASS canonical field adapter',piece.title,piece.count);
  }
  await page.locator('#layer-SE').check();
  await page.locator('#special').selectOption({index:1});
  assert.match(await page.locator('#special-panel').textContent(),/SE02/);
  assert(await frame().locator('.layer-SE').count()>0);
  await page.getByRole('button',{name:'Подтвердить по исполнению'}).first().click();
  assert.match(await page.locator('#statistics').textContent(),/1 \/ 24/);
  await page.locator('#group').selectOption('holds');
  await page.locator('#yellow-next').click();
  assert(await page.locator('#yellow-group option').count()>0);
  await page.locator('#hand').selectOption('L');
  assert.match(await page.locator('#status').textContent(),/нет исходного расчёта/);
  assert.equal(await page.locator('#attack').isDisabled(),true);
  console.log('PASS SE review state, yellow navigation, missing LH data');
  assert.deepEqual(workers,[]);
  assert.deepEqual(errors,[]);
  const tablet=await browser.newContext({viewport:{width:820,height:1180},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await tablet.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
  const touch=await tablet.newPage();
  await touch.goto(root,{waitUntil:'domcontentloaded',timeout:65000});
  await touch.waitForFunction(()=>document.querySelector('#status').textContent.includes('64 атак'));
  await fieldReady(touch);
  const action=frame(touch).locator('#play12-score g[data-event-id]').first();
  await action.tap({force:true});
  assert.match(await touch.locator('#diagnostics').textContent(),/#\d+/);
  if(process.env.PLAY12_SCREENSHOTS!=='0')await touch.screenshot({path:join(output,'review-tablet.png'),fullPage:false,animations:'disabled'});
  console.log('PASS tablet viewport 820×1180 in '+browser.browserType().name());
}finally{await browser.close();}
