const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const fixture='MVP/tests/fixtures/e01-legacy-reimport.musicxml';
const origin=process.env.PLAY12_TEST_BASE_URL||'http://127.0.0.1:8874';
const legacyBundle=process.env.PLAY12_TEST_LEGACY_BUNDLE;
assert(legacyBundle,'Set PLAY12_TEST_LEGACY_BUNDLE to the checked Fingering Engine 1.2.0 bundle');
(async()=>{
 const browser=await chromium.launch();
 try{
  const c=await browser.newContext({viewport:{width:1440,height:900}});
  await c.addInitScript(()=>localStorage.setItem('play12.import.help-seen.v1','1'));
  const p=await c.newPage();
  const base=origin+'/ru/MVP/';
  const importFile=async()=>{
   await p.goto(base+'import/');
   await p.waitForFunction(()=>document.querySelector('#file')?.disabled===false);
   await p.locator('#file').setInputFiles(fixture);
   await p.locator('#save').click();
   await p.waitForFunction(()=>window.play12MainController?.document,null,{timeout:35000});
  };
  const measure=()=>p.evaluate(()=>{
   const {document:doc}=play12MainController;
   const notes=Play12Editor.events(Play12Editor.effective(doc));
   return {id:doc.id,version:doc.run.version,revision:doc.revision,handIDs:doc.partIds,
    assigned:notes.filter(n=>n.method.finger!=null).length,unassigned:notes.filter(n=>n.method.finger==null).map(n=>n.id),sourceHash:doc.sourceHash,
    contacts:doc.run.contacts.filter(c=>c.sharedAcrossHands).map(c=>({...c,assigned:doc.run.contactAssignments[c.id]}))};
  });
  const historical='**/MVP/editor/fingering-v12.bundle.js?*';
  await c.route(historical,r=>r.fulfill({path:legacyBundle,contentType:'text/javascript'}));
  await importFile();
  const legacy=await measure();console.log({legacy});
  assert.equal(legacy.version,'1.2.0');assert.equal(legacy.assigned,1);
  await c.unroute(historical);
  await importFile();
  const current=await measure();console.log({current});
  assert.equal(legacy.id,current.id);
  assert.equal(current.assigned,3);
  assert.equal(current.version,'1.2.1');
  assert.equal(current.revision,legacy.revision+1);
  assert.equal(current.sourceHash,legacy.sourceHash);
  assert.equal(current.contacts.length,1);
  assert.deepEqual(current.contacts[0].ids,['P1.m0.e0','P1.m0.e3']);
  await p.reload();
  await p.waitForFunction(()=>window.play12MainController?.document);
  assert.deepEqual(await measure(),current);
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
