import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {libraryReferences} from './library-references.mjs';
import {recognizeBrickStructures, partitionAt} from './structures.mjs';

const [baseFile, musicxml, referenceFile, output, trackId] = process.argv.slice(2);
if (!output || !trackId) throw Error('Usage: node study.mjs Play12-Bricks.html score.musicxml archive.json|- output.json P1:1');
const {DOMParser} = await import(process.env.PLAY12_XML_DOM ?? 'linkedom');
const base = readFileSync(baseFile, 'utf8');
const [profileSource, stageOne] = [...base.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const xmlSource = readFileSync(musicxml, 'utf8');
const archived = referenceFile === '-' ? null : JSON.parse(readFileSync(referenceFile, 'utf8'));
const inputs = {DOMParser, xmlSource, trackId};
const {data, profile, track, warnings} = runInNewContext(profileSource + '\n' + stageOne + `
  const score = parseScore(xmlSource);
  const track = score.tracks.find(t => t.id === trackId);
  if (!track) throw Error('No such staff: ' + trackId);
  ({data: groupNotes(track.notes), profile:DEFAULT_PROFILE, track, warnings:score.warnings});
`, {...inputs});
let groups = data, routes, patterns;
if (archived) {
  const timings = g => [g.t, g.att.map(n => [n.p, n.e]), g.hold];
  const savedTimings = archived.groups.map(g => [g.time, g.attacks.map(n => [n.pitch, n.end]), g.holds]);
  if (JSON.stringify(data.map(timings)) !== JSON.stringify(savedTimings))
    throw Error('Archived positions do not match the imported canonical groups');
  routes = archived.routes.map(route => route.label === archived.selectedRoute ? {...route,
    specialGroupIndices:archived.groups.flatMap((group, i) => group.special ? [i] : [])} : route);
  patterns = archived.repeats;
} else {
  if (!trackId.endsWith(':1')) throw Error('Stage-1 reference profile is only for RH');
  const generated = runInNewContext(profileSource + '\n' + stageOne + `
    const track = parseScore(xmlSource).tracks.find(t => t.id === trackId);
    analyze(DEFAULT_PROFILE, track.notes, {move:2,mid:.25,black:.1,repeat:.4,unique:3});
  `, {...inputs});
  ({groups, routes, reps:patterns} = generated);
  routes = routes.map(({steps, ...rest}) => rest);
}
const hash = value => createHash('sha256').update(value).digest('hex');
const initial = JSON.stringify({groups, routes, patterns});
const input = {groups,routes,patterns,hand:trackId.endsWith(':1') ? 'R' : 'L',trackId,profile:profile.name};
const library = libraryReferences();
const result = recognizeBrickStructures(input, library);
function verifyPartition(route, ordinal) {
  const selected = partitionAt(route, ordinal);
  const ids = selected.flatMap(id => route.candidates[id].attackIds);
  if (ids.length !== result.processedAttacks || new Set(ids).size !== ids.length ||
      result.groups.some(g => g.attacks.some(note => !ids.includes(note.id)))) throw Error('Partition loses or repeats attacks');
}
for (const route of result.routes) {
  const known = [...route.fixedStructures.flatMap(id=>route.candidates[id].attackIds),
    ...route.graphs.flatMap(graph=>graph.elements.flat())];
  if (new Set(known).size !== result.processedAttacks || known.length !== result.processedAttacks)
    throw Error('Fixed units and melodic graphs are not a partition of the source');
  for (const graph of route.graphs) for (const [vertex, choices] of graph.nodes.entries()) {
    const ids = new Set();
    for (const choice of choices) {
      if (ids.has(choice.id) || choice.next <= vertex ||
          JSON.stringify(route.candidates[choice.id].attackIds) !==
          JSON.stringify(graph.elements.slice(vertex >> 1, choice.next >> 1).flat()))
        throw Error('Graph choice repeats, skips or changes canonical attacks');
      ids.add(choice.id);
    }
  }
  if (BigInt(route.partitionCount) < 1n) throw Error('No partition');
  for (const index of new Set([0n, BigInt(route.partitionCount)/2n, BigInt(route.partitionCount)-1n]))
    verifyPartition(route, index);
}
if (initial !== JSON.stringify({groups, routes, patterns})) throw Error('Stage-1 mutation');
const deterministic = data => JSON.stringify(data, (key, value) => key === 'elapsedMs' ? undefined : value);
if (deterministic(result) !== deterministic(recognizeBrickStructures(input, library))) throw Error('Non-deterministic replay');
writeFileSync(output, JSON.stringify({
  source:{musicxmlSha256:hash(xmlSource), stageOneHtmlSha256:hash(base),
    stageOneArchiveSha256:archived ? hash(readFileSync(referenceFile)) : null, mode:archived ? 'ARCHIVED_ROUTES_VERIFIED' : 'REPLAY_UNMODIFIED_STAGE_ONE', track:track.label},
  stageOne:{profile:{name:profile.name,hand:profile.hand}, routes, patterns, warnings},
  noteStructures:result
}));
console.log(JSON.stringify({track:track.label, attacks:result.processedAttacks,
  archived:Boolean(archived), elapsedMs:result.elapsedMs,
  routes:result.routes.map(route => ({id:route.id,bricks:route.bricks.length, partitions:route.partitionCount,
    types:Object.fromEntries([...new Set(Object.values(route.candidates).map(x=>x.type))].sort().map(type =>
      [type, Object.values(route.candidates).filter(x=>x.type===type).length]))}))}));
