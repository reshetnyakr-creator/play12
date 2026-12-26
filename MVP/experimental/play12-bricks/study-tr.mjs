import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {analyzeBrickTransitions} from './transitions.mjs';

const [baseline, input, output] = process.argv.slice(2);
if (!output) throw Error('Usage: node study-tr.mjs Play12-Bricks.html ms-study.json output.json');
const sha = value => createHash('sha256').update(value).digest('hex');
const source = readFileSync(baseline,'utf8');
const bytes = readFileSync(input);
const saved = JSON.parse(bytes);
assert.equal(sha(source),saved.source.stageOneHtmlSha256);
const [profileScript] = source.matchAll(/<script>([\s\S]*?)<\/script>/g);
const {profile,frame} = runInNewContext(profileScript[1]+
  '\n({profile:DEFAULT_PROFILE,frame:{outer:DEFAULT_PROFILE.yellow,reachableOffsets:map(DEFAULT_PROFILE)'+
  '.filter(row=>row.g.length||row.y.length).map(row=>row.n)}})');
const original = JSON.stringify(saved.noteStructures);
const ms = saved.noteStructures;
assert.equal(ms.hand,'R','The archived control profile belongs to RH');
assert.equal(profile.name,ms.profile);
const transitions = analyzeBrickTransitions({hand:ms.hand,groups:ms.groups,routes:ms.routes,frame});
const stable = value=>JSON.stringify(value,(key,entry)=>key==='elapsedMs'?undefined:entry);
assert.equal(stable(transitions),stable(analyzeBrickTransitions({hand:ms.hand,groups:ms.groups,routes:ms.routes,frame})));
assert.equal(original,JSON.stringify(ms));
for (const [index,route] of transitions.routes.entries()) {
  const bricks = ms.routes[index].bricks;
  assert.equal(route.boundaries.length,bricks.length-1);
  for (const [i,b] of route.boundaries.entries()) {
    assert.equal(b.fromBrickId,bricks[i].id);
    assert.equal(b.toBrickId,bricks[i+1].id);
    assert.equal(b.fromPosition.center,bricks[i].c);
    assert.equal(b.toPosition.center,bricks[i+1].c);
    for (const result of Object.values(b.mechanisms)) assert(result.reasons.length);
  }
}
writeFileSync(output,JSON.stringify({...saved,transitionInput:{msReportSha256:sha(bytes),frame},transitions}));
console.log(JSON.stringify({attacks:ms.processedAttacks,elapsedMs:transitions.elapsedMs,
  routes:transitions.routes.map(({id,summary,elapsedMs})=>({id,...summary,elapsedMs}))}));
