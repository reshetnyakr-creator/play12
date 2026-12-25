import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import editor from '../../editor/core.js';
import {analyzePersonalPositionMap} from './personal-position-map.mjs';
import {authorControlProfile, referenceProfile} from './personal-frame.mjs';

const [path, output, profilePath='reference', heat='on']=process.argv.slice(2);
if (!path || !output || !['on', 'off'].includes(heat))
  throw Error('Usage: node personal-pm-study.mjs input.musicxml report.json [reference|author|profile.json] [on|off]');
const {DOMParser}=await import(process.env.PLAY12_XML_DOM??'linkedom');
globalThis.DOMParser=DOMParser;
const xml=readFileSync(path,'utf8'), mapping={};
for(const part of editor.parseMusicXML(xml).querySelectorAll('part')){
  const id=part.getAttribute('id');
  const staves=new Set([...part.querySelectorAll('note')].map(n=>n.querySelector('staff')?.textContent.trim()||'1'));
  for(const staff of staves){
    const clef=[...part.querySelectorAll('clef')].find(c=>(c.getAttribute('number')||'1')===staff);
    const sign=clef?.querySelector('sign')?.textContent.trim();
    const hand=staves.has('1')&&staves.has('2')?(staff==='1'?'R':staff==='2'?'L':null):sign==='F'?'L':sign==='G'?'R':null;
    if(!hand)throw Error('Unknown hand in '+id+':'+staff);
    mapping[id+':'+staff]=hand;
  }
}
const score=editor.importXML(xml,mapping);
const hash=v=>createHash('sha256').update(v).digest('hex');
const commit=process.env.PLAY12_COMMIT??execFileSync('git',['-C',fileURLToPath(new URL('.',import.meta.url)),'rev-parse','HEAD'],{encoding:'utf8'}).trim();

const handProfile = profilePath === 'reference' ? referenceProfile : profilePath === 'author' ?
  authorControlProfile : JSON.parse(readFileSync(profilePath, 'utf8'));
const report = analyzePersonalPositionMap(editor, score, {}, {handProfile, useHeat: heat === 'on'});
writeFileSync(output, JSON.stringify({...report, commit, sourceHash: hash(xml)}));
console.log(JSON.stringify({profile: report.profile.id, heat, attacks: report.canonicalAttacks,
  hands: Object.fromEntries(Object.entries(report.hands).map(([hand, data]) => [hand, {
    attacks: data.contacts.length, centers: Object.keys(data.frames).length, segments: data.segments.length,
    unresolved: data.layers.filter(layer => layer.center == null).flatMap(layer => layer.attackIds).length,
    metrics: data.metrics
  }]))}));
