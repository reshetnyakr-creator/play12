import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {resolve} from 'node:path';
import editor from '../../editor/core.js';
import {analyzePositionStage} from './position-stage.mjs';
import {profileInfo} from '../fingering-v21/profile.mjs';

const [xmlPath, outputPath, ...requestedModes] = process.argv.slice(2);
if (!xmlPath || !outputPath) throw Error('Usage: node position-stage-study.mjs source.musicxml output.json [A B C D]');
const {DOMParser} = await import(process.env.PLAY12_XML_DOM ?? 'linkedom');
globalThis.DOMParser = DOMParser;
const source = readFileSync(xmlPath);
const xml = source.toString('utf8');
const handMap = {};
for (const part of editor.parseMusicXML(xml).querySelectorAll('part')) {
  const partId = part.getAttribute('id');
  const staves = new Set([...part.querySelectorAll('note')].map(n => n.querySelector('staff')?.textContent.trim() || '1'));
  for (const staff of staves) {
    const clef = [...part.querySelectorAll('clef')].find(c => (c.getAttribute('number') || '1') === staff);
    const sign = clef?.querySelector('sign')?.textContent.trim();
    const hand = staves.has('1') && staves.has('2') ? (staff === '1' ? 'R' : staff === '2' ? 'L' : null)
      : sign === 'G' ? 'R' : sign === 'F' ? 'L' : null;
    if (!hand) throw Error('Unknown hand for ' + partId + ':' + staff);
    handMap[partId + ':' + staff] = hand;
  }
}
const score = editor.importXML(xml, handMap);
const hash = value => createHash('sha256').update(value).digest('hex');
const options = {beamWidth: 16, maxStates: 250000, budgetPortions: [250000, 250000, 250000]};
const study = {source: resolve(xmlPath), title: score.source.title, sourceHash: hash(source),
  scoreHash: hash(JSON.stringify(score)), handMap, profile: profileInfo, baselineOptions: options, modes: {}};
for (const mode of requestedModes.length ? requestedModes : ['A', 'B', 'C', 'D']) {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const result = analyzePositionStage(editor, score, {}, {...options, mode});
  study.modes[mode] = {...result, elapsedMs: performance.now() - start,
    cpuMicroseconds: process.cpuUsage(cpu), processPeakRssKiB: process.resourceUsage().maxRSS};
}
writeFileSync(outputPath, JSON.stringify(study, null, 2) + '\n');
