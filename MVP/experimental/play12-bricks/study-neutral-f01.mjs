import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as geometry from './primary-geometry.mjs';
import {primaryLibrary} from './primary-library.mjs';
import {assignPrimaryFingering,auditPrimaryFingering} from './primary-fingering.mjs';

const [html,archive,musicxml,mode,output]=process.argv.slice(2);
if(!output||!['before','after'].includes(mode))throw Error('Usage: node study-neutral-f01.mjs original-primary.html archived-browser-report.json source.musicxml before|after output.json');
const original=readFileSync(html,'utf8');
const archived=readFileSync(archive);
const score=readFileSync(musicxml,'utf8');
const d=JSON.parse(archived);
const sha=value=>createHash('sha256').update(value).digest('hex');
const [profileScript,parserScript]=[...original.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const {DOMParser}=await import(process.env.PLAY12_XML_DOM??'linkedom');
const {profile,groups}=runInNewContext(profileScript+'\n'+parserScript+`
const imported = parseScore(score);
const t=imported.tracks.find(t=>t.id===trackId);
if(!t)throw Error('Archived staff not present in MusicXML');
({profile:DEFAULT_PROFILE,groups:groupNotes(t.notes)})
`,{DOMParser,score,trackId:d.noteStructures.trackId});
const ms=d.noteStructures;
assert.equal(ms.hand,'R');
assert.equal(d.profile.name,profile.name);
assert.deepEqual(JSON.parse(JSON.stringify(profile.green)),d.profile.green);
assert.deepEqual(JSON.parse(JSON.stringify(profile.yellow)),d.profile.yellow);
assert.equal(d.primary.routeId,ms.routes[0].id);
assert(ms.routes[0].bricks.every(b=>Number.isInteger(b.c)),'Current main route must have a valid center in every brick');
assert.equal(d.source,'interstellar-suite-hans-zimmer.musicxml.xml');
const canonical=groups.map(g=>[g.t,g.att.map(n=>[n.id,n.p,n.e,String(n.voice),String(n.measure)]),g.hold]);
const attackKeys=new Map(ms.groups.flatMap(g=>g.attacks.map(n=>[n.id,n.pitch])));
const saved=ms.groups.map(g=>[g.time,g.attacks.map(n=>[n.id,n.pitch,n.end,String(n.line),String(n.measure)]),
  [...new Set(g.heldFrom.map(id=>attackKeys.get(id)))].sort((a,b)=>a-b)]);
assert.equal(JSON.stringify(canonical),JSON.stringify(saved),'Archived canonical track differs from the original MusicXML');
const routesBefore=JSON.stringify(ms);
const transitionsBefore=JSON.stringify(d.transitions);
const config={ms,transitions:d.transitions,library:primaryLibrary(),patterns:d.repeats,
  physical:geometry.makePrimaryGeometry(mode==='after'?geometry.controlRightSequentialAccess(profile):profile,ms.hand)};
const primary=assignPrimaryFingering(config);
const frozen=JSON.stringify(primary);
const audit=auditPrimaryFingering({...config,primary});
assert.equal(JSON.stringify(primary),frozen,'Audit changed assignments');
assert.equal(JSON.stringify(ms),routesBefore);
assert.equal(JSON.stringify(d.transitions),transitionsBefore);
if(mode==='before'){
  assert.deepEqual(primary.attacks,d.primary.attacks,'Could not reproduce the archived assignments');
  assert.deepEqual(audit.summary,d.audit.summary,'Could not reproduce the archived audit');
}
assert.equal(primary.attacks.length,ms.processedAttacks);
const context={source:d.source,track:d.track,profile:d.profile,experimentalWeights:d.experimentalWeights,
  sourceMusicXMLSha256:sha(score),archiveSha256:sha(archived),originalHtmlSha256:sha(original),mainRouteSha256:sha(JSON.stringify(ms.routes[0])),
  canonicalAttacksSha256:sha(JSON.stringify(ms.groups)),mainPartitionSha256:sha(JSON.stringify(ms.routes[0].defaultPartition)),
  transitionsSha256:sha(transitionsBefore),missingPositionCenters:0,mode};
writeFileSync(output,JSON.stringify({context,route:ms.routes[0],primary,audit}));
console.log(JSON.stringify({context,summary:audit.summary,assignmentMs:primary.elapsedMs,auditMs:audit.elapsedMs}));
