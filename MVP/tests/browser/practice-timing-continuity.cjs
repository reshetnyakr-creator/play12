'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PLAY12_TEST_BASE_URL || 'http://127.0.0.1:8798';
const output = process.env.PLAY12_TEST_OUTPUT_DIR || '/tmp/play12-practice-timing';
fs.mkdirSync(output, {recursive:true});

async function enterMain(page) {
  await page.goto(`${base}/ru/MVP/main/`);
  await page.waitForFunction(() => window.Play12Editor?.Store && window.Play12MainData);
  const source = fs.readFileSync('MVP/tests/fixtures/piano-workspace.musicxml', 'utf8');
  await page.evaluate(async xml => {
    const score = Play12Editor.importXML(xml);
    const sourceHash = await Play12Editor.hash(xml);
    for (const event of Play12Editor.events(score)) event.source_fingering = 1;
    score.editor.metricMap.sourceHash = sourceHash;
    await Play12Editor.Store.put({
      schema:'play12-editor-document/1', id:'timing-fixture', title:'Practice timing',
      source:xml, sourceHash, score, run:{}, runs:[], mode:'source', manual:{},
      history:[], cursor:0, revision:1, userId:Play12MainData.profile().userId
    });
  }, source);
  await page.goto(`${base}/ru/MVP/main/?composition=timing-fixture`);
  await page.waitForFunction(() => window.play12MainController?.document);
  await page.locator('#practice-board-mode').click();
  await page.locator('#practice-left-hand').click();
}

async function enterTutorial(page) {
  await page.goto(`${base}/ru/MVP/tutorial/`);
  await page.waitForFunction(() => window.play12Playback);
  await page.locator('#onboarding-start').click();
  await page.locator('#onboarding-demo').click();
  const skip = page.locator('#onboarding-skip');
  for (let i=0;i<5;i++) await skip.click();
  await page.waitForFunction(() => play12Onboarding.getState().practiceGuideStage==='practice-info');
  await page.locator('#practice-board-mode').click();
  await page.locator('#practice-left-hand').click();
  await page.waitForFunction(() => play12Onboarding.getState().practiceGuideStage==='ready');
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.PLAY12_TEST_CHROMIUM,args:['--disable-gpu']});
  const results = [];
  try {
    for (const mode of ['main','tutorial']) {
      const page = await browser.newPage({viewport:{width:1440,height:900}});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      await (mode==='main' ? enterMain : enterTutorial)(page);
      await page.locator('#play').click();
      await page.waitForFunction(() => window.play12Playback.waitingForInput);
      const data = await page.evaluate(async () => {
        const c = play12Playback;
        const expected = c.waitingForInput;
        const position = expected.start;
        const pitches = [...new Set(expected.events.map(event => event.midi))];
        const input = {id:'timing-test',name:'Simulated Web MIDI'};
        const send = (note, pressed) => play12MidiDiagnostic.handleMessage({data:[pressed?0x90:0x80,note,pressed?100:0]}, input);
        const snapshot = () => ({
          audioTime:c.audioContext.currentTime, position:c.clock.position,
          scoreY:Number(new DOMMatrixReadOnly(getComputedStyle(c.svg).transform).m42),
          progress:Number(c.stage.dataset.progress),
          round:c.roundNavigator.root.style.getPropertyValue('--round-nav-offset')
        });
        const robot = [];
        const original = c.audio.noteOn.bind(c.audio);
        c.audio.noteOn = (key,note,dynamic,when,endsAt,...rest) => {
          if (key.startsWith('robot:')) robot.push({key,note,when,endsAt,position:c.clock.position});
          return original(key,note,dynamic,when,endsAt,...rest);
        };
        const frozen = snapshot();
        const wrong = pitches[0]===0 ? 127 : 0;
        send(wrong,true);send(wrong,false);
        await new Promise(resolve => setTimeout(resolve,3000));
        const before = snapshot();
        const noteOns = [];
        for (const pitch of pitches) {
          noteOns.push({pitch,audioTime:c.audioContext.currentTime});
          send(pitch,true);send(pitch,false);
        }
        const immediatelyAfter = snapshot();
        const anchor = {audioTime:c.clock.anchorAudioTime,position:c.clock.anchorQuarter};
        const following = c.expectedPracticeEvent;
        const frames = [];
        while (frames.length<240 && !c.waitingForInput) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          frames.push(snapshot());
        }
        return {
          metronome:c.metronomeInput.checked, bpm:c.clock.bpm, due:expected.expectedAudioTime, position,
          frozen,before,noteOns,acceptedAt:expected.confirmedAtAudioTime,immediatelyAfter,anchor,
          following:following && {position:following.start,due:following.expectedAudioTime,interval:c.clock.secondsBetween(position,following.start)},
          nextGate:c.waitingForInput?.start,frames,robot
        };
      });
      assert.equal(data.metronome,false);
      assert.equal(data.frozen.position,data.position);
      assert.equal(data.before.position,data.position);
      assert.equal(data.before.scoreY,data.frozen.scoreY);
      assert.equal(data.before.progress,data.frozen.progress);
      assert.equal(data.before.round,data.frozen.round);
      assert(data.acceptedAt-data.due>=2.9);
      assert.equal(data.anchor.audioTime,data.acceptedAt);
      assert.equal(data.anchor.position,data.position);
      // AudioContext may tick between acceptance and the browser sampling position.
      const elapsed=data.immediatelyAfter.audioTime-data.acceptedAt;
      assert(data.immediatelyAfter.position-data.position<=elapsed*data.bpm/60+.0001);
      assert(data.following && data.frames.length>1);
      assert.equal(data.nextGate,data.following.position);
      assert(Math.abs(data.following.due-data.acceptedAt-data.following.interval)<1e-8);
      assert(data.frames.at(-1).audioTime>=data.following.due-.003);
      assert.deepEqual(errors,[]);
      results.push({mode,...data});
      await page.close();
    }
  } finally { await browser.close(); }
  fs.writeFileSync(`${output}/browser-trace.json`, JSON.stringify(results,null,2)+'\n');
  console.log('Main and Tutorial kept position after a 3 s simulated MIDI wait');
})().catch(error => { console.error(error); process.exitCode=1; });
