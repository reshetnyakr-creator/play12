import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [html,musicxml,expected]=process.argv.slice(2);
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const portable=process.env.CHROMIUM_MODULE?(await import(process.env.CHROMIUM_MODULE)).default:null;
const browser=await chromium.launch(portable?{executablePath:await portable.executablePath(),args:portable.args}:{});
try{
  const d=JSON.parse(readFileSync(expected,'utf8'));
  const page=await browser.newPage({acceptDownloads:true,viewport:{width:1400,height:960}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(resolve(html)).href);
  await page.locator('#file').setInputFiles(musicxml);
  await page.locator('#run').click();
  await page.locator('[data-finger]').first().waitFor({timeout:90000});
  assert.equal(await page.locator('#keyboard .center div').first().textContent(),'2·3·4');
  const pending=page.waitForEvent('download',{timeout:90000});
  await page.locator('#export').click({timeout:90000});
  const report=JSON.parse(readFileSync(await (await pending).path(),'utf8'));
  const {elapsedMs: actualMs,...actualRoute}=report.noteStructures.routes[0];
  const {elapsedMs: expectedMs,...expectedRoute}=d.route;
  assert.deepEqual(actualRoute,expectedRoute);
  assert.deepEqual(report.primary.attacks,d.primary.attacks);
  assert.deepEqual(report.audit.summary,d.audit.summary);
  assert.deepEqual(errors,[]);
  console.log('PASS offline Interstellar; 2·3·4 shown, exported route, assignments and audit match fixed replay');
}finally{await browser.close();}
