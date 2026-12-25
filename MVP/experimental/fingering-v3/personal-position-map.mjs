import {normalize} from '../fingering-v2/adapter.mjs';
import {layersFor} from '../fingering-v2/structures.mjs';
import {keys} from '../fingering-v21/profile.mjs';
import {activity} from './position-heat.mjs';
import {fingers, frameReach, pairReach, personalFrame, readFrameProfile} from './personal-frame.mjs';

const POLICY = [
  'unlocalizedAttacks', 'adaptationOrUncertainEpisodes', 'uncertainPoseLayersOrOpenTransfers',
  'negativeLocalCentralActivity', 'negativeGlobalCentralActivity', 'transfers'
];
const compare = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};
const add = (a, b) => a.map((n, i) => n + b[i]);
const serialize = ({id, ids, key, hand, start, end}) =>
  ({id, sourceIds: ids, key, hand, startQ: String(start), endQ: String(end)});

function contactLayers(contacts, blocked) {
  let active = [];
  return layersFor(contacts).map((attacks, layer) => {
    const at = attacks[0].start;
    const entering = attacks.filter(n => !blocked.has(n.id));
    const held = active.filter(n => n.end.cmp(at) > 0);
    const previousRelease = active.reduce((latest, note) =>
      latest == null || note.end.cmp(latest) > 0 ? note.end : latest, null);
    active = [...held, ...entering];
    return {layer, at, attacks, entering, held, active,
      gap: previousRelease == null || previousRelease.cmp(at) > 0 ? null : String(at.sub(previousRelease))};
  });
}

function configurations(row, frame, profile, hand, metrics) {
  if (row.active.length > 5 || new Set(row.active.map(n => n.key)).size !== row.active.length) return [];
  const poses = [];
  const pose = [];
  function visit(index, used, rank, central, reasonCodes) {
    if (index === row.active.length) {
      poses.push({rank, binding: {...Object.fromEntries(pose.map(c => [c.id, c.finger]))}, central, reasonCodes});
      return;
    }
    const note = row.active[index];
    for (const finger of note.lock == null ? fingers : [note.lock]) {
      if (used.has(finger)) continue;
      metrics.reachChecks++;
      const reach = frame ? frameReach(frame, finger, note.key) : null;
      if (reach && !reach.proposed) continue;
      const current = {id: note.id, key: note.key, finger};
      const pairChecks = pose.map(contact => pairReach(hand, contact, current, profile));
      if (pairChecks.some(check => check.zone === 'red')) continue;
      const open = pairChecks.filter(check => check.rank === 3);
      const nextRank = Math.max(rank, reach?.rank ?? 3, ...pairChecks.map(check => check.rank));
      pose.push(current);
      used.add(finger);
      visit(index + 1, used, nextRank, index >= row.held.length && finger >= 2 && finger <= 4 && reach?.rank < 3
        ? [...central, note.id] : central, [...reasonCodes, ...open.map(c => c.reason),
        ...(reach?.reason ? [reach.reason] : [])]);
      used.delete(finger);
      pose.pop();
    }
  }
  visit(0, new Set(), 0, [], []);
  metrics.configurationWitnesses += poses.length;
  return poses;
}

function localMaps(rows, frames) {
  // For each center, take each maximal contiguous run with a local witness.
  // Held notes enter the feasibility test. Heat counts attacks once.
  const maps = {};
  for (const frame of frames.values()) {
    let start = 0;
    while (start < rows.length) {
      if (!rows[start].poses.has(frame.center)) { start++; continue; }
      let end = start + 1;
      while (end < rows.length && rows[end].poses.has(frame.center)) end++;
      const byKey = activity(rows.slice(start, end).flatMap(r => r.attacks));
      const id = frame.id + ':' + start + '-' + (end - 1);
      maps[id] = {startLayer: start, endLayer: end - 1, byKey};
      for (let i = start; i < end; i++) rows[i].local.set(frame.center, id);
      start = end;
    }
  }
  return maps;
}

const signature = (binding, contacts) => contacts.map(n => binding[n.id] ?? '-').join(',');
const positionId = (hand, center) => center == null ? null : 'PM:' + hand + ':' + center;
const costObject = score => Object.fromEntries(POLICY.map((criterion, i) => [criterion, score[i]]));

function compareContinuity(priorCenter, row, candidates, selectedScore) {
  if (priorCenter == null) return {reason: 'NO_PRIOR_CENTER', previous: null};
  const previous = candidates[String(priorCenter)] ?? null;
  if (!previous) return {reason: Object.entries(row.exclusions).find(([, centers]) =>
    centers.includes(priorCenter))?.[0] ?? 'NO_PRIOR_CENTER_WITNESS', previous};
  if (!previous.reachable) return {reason: 'NO_COMPATIBLE_HELD_CONTINUATION', previous};
  const deciding = POLICY.find((c, i) => previous.bestPrefix[c] !== selectedScore[i]);
  return {reason: deciding && previous.bestPrefix[deciding] > selectedScore[POLICY.indexOf(deciding)] ?
    'BETTER_SELECTED_PREFIX' : 'COMPLETE_ROUTE_CONTEXT', decidingPrefixCriterion: deciding ?? null, previous};
}

function chooseRoute(rows, heat, local, useHeat, metrics) {
  let previous = [];
  const bestByLayer = [];
  let lossOfContinuity = false;
  for (const row of rows) {
    const predecessors = new Map();
    for (const node of previous) {
      const match = node.gap ? '*' : signature(node.pose.binding, row.held);
      if (!predecessors.has(match)) predecessors.set(match, []);
      predecessors.get(match).push(node);
    }
    const outgoing = row.active.filter(n => row.nextAt && n.end.cmp(row.nextAt) > 0);
    const nodes = new Map();
    const diagnostic = {};
    for (const [center, poses] of row.poses) {
      const localHeat = local[row.local.get(center)]?.byKey ?? {};
      let atCenter;
      for (const pose of poses) {
        const usedCentral = new Set(pose.central);
        const centralAttacks = row.entering.filter(n => usedCentral.has(n.id));
        const scoreHere = [center == null ? row.entering.length : 0, Number(pose.rank >= 2),
          Number(pose.rank === 3), useHeat ? -centralAttacks.reduce((n, c) => n + (localHeat[c.key] ?? 0), 0) : 0,
          useHeat ? -centralAttacks.reduce((n, c) => n + (heat[c.key] ?? 0), 0) : 0, 0];
        const compatible = predecessors.get(signature(pose.binding, row.held)) ?? [];
        const candidates = previous.length ? [...compatible, ...predecessors.get('*') ?? []] : [null];
        const state = String(center) + '/' + signature(pose.binding, outgoing);
        for (const parent of candidates) {
          metrics.routeLinks++;
          const movement = parent && parent.center != null && center != null && parent.center !== center;
          const previousScore = parent?.score ?? POLICY.map(() => 0);
          const score = add(previousScore, scoreHere);
          if (movement) { score[1]++; score[2]++; score[5]++; }
          const existing = nodes.get(state);
          if (existing && compare(existing.score, score) <= 0) continue;
          const node = {center, pose, score, parent, movement, gap: false};
          nodes.set(state, node);
          if (!atCenter || compare(score, atCenter) < 0) atCenter = score;
        }
      }
      diagnostic[String(center)] = {configurations: poses.length, reachable: Boolean(atCenter),
        bestPrefix: atCenter ? costObject(atCenter) : null};
    }
    if (!nodes.size) {
      // Retain every attack in a diagnostic gap. No witness is asserted
      // for contacts whose continuity crosses a gap.
      const parent = previous.reduce((best, node) => !best || compare(node.score, best.score) < 0 ? node : best, null);
      const score = add(parent?.score ?? POLICY.map(() => 0), [row.attacks.length, 1, 1, 0, 0, 0]);
      nodes.set('gap', {center: null, pose: null, score, parent, movement: false, gap: true});
      lossOfContinuity = true;
    }
    previous = [...nodes.values()];
    bestByLayer.push(diagnostic);
    metrics.frontierPeak = Math.max(metrics.frontierPeak, previous.length);
  }
  const route = [];
  let node = previous.reduce((best, current) => !best || compare(current.score, best.score) < 0 ? current : best, null);
  const score = node ? costObject(node.score) : null;
  while (node) { route.push(node); node = node.parent; }
  return {route: route.reverse(), score, bestByLayer, lossOfContinuity};
}

export function analyzeHand(contacts, blocked, hand, profile, useHeat) {
  const started = performance.now();
  const heat = activity(contacts);
  const frames = new Map(keys.map(center => [center, personalFrame(hand, center, profile)]));
  const rows = contactLayers(contacts, blocked);
  const metrics = {reachChecks: 0, configurationWitnesses: 0, routeLinks: 0, frontierPeak: 0};
  for (const [i, row] of rows.entries()) {
    row.nextAt = rows[i + 1]?.at;
    row.poses = new Map();
    row.local = new Map();
    row.exclusions = {NO_KEY_DOMAIN_PROPOSAL: [], NO_JOINT_CONTACT_WITNESS: []};
    for (const [center, frame] of frames) {
      if (!row.active.length || row.active.some(n => !(n.lock == null ? fingers : [n.lock])
        .some(f => frameReach(frame, f, n.key).proposed))) {
        row.exclusions.NO_KEY_DOMAIN_PROPOSAL.push(center);
        continue;
      }
      const poses = configurations(row, frame, profile, hand, metrics);
      if (poses.length) row.poses.set(center, poses);
      else row.exclusions.NO_JOINT_CONTACT_WITNESS.push(center);
    }
    const open = configurations(row, null, profile, hand, metrics);
    if (open.length) row.poses.set(null, open);
  }
  const local = localMaps(rows, frames);
  const {route, score, bestByLayer, lossOfContinuity} = chooseRoute(rows, heat, local, useHeat, metrics);
  const seen = new Set();
  const segments = [];
  let unsupportedContinuity = new Set();
  const layers = rows.map((row, i) => {
    const node = route[i];
    unsupportedContinuity = new Set(row.held.filter(note => unsupportedContinuity.has(note.id)).map(note => note.id));
    if (node.gap) for (const note of row.active) unsupportedContinuity.add(note.id);
    const id = positionId(hand, node.center);
    const previous = segments.at(-1);
    const same = previous && previous.positionId === id;
    const blockedIds = row.attacks.filter(n => blocked.has(n.id)).map(n => n.id);
    const status = node.center == null ? 'UNLOCALIZED' : node.pose.rank === 3 ? 'UNKNOWN' :
      node.pose.rank === 2 ? 'ADAPTATION_MODEL' : 'COMFORT_MODEL';
    const reason = node.gap ? 'NO_COMPATIBLE_CONTACT_WITNESS' : node.center == null ? 'NO_SELECTED_FRAME_WITNESS' :
      same ? status === 'ADAPTATION_MODEL' ? 'ADAPT_IN_FIXED_FRAME' : 'KEEP_FIXED_CENTER' :
      seen.has(id) ? 'RETURN_TO_SAME_CENTER' : node.movement ? 'CHANGE_CENTER_FOR_ROUTE' : 'ENTER_FRAME';
    if (!same) {
      segments.push({positionId: id, center: node.center, startLayer: i, endLayer: i, attackIds: [],
        return: id != null && seen.has(id), reason, previousPositionId: previous?.positionId ?? null});
      if (id) seen.add(id);
    }
    const segment = segments.at(-1);
    segment.endLayer = i;
    segment.attackIds.push(...row.attacks.map(n => n.id));
    const candidates = bestByLayer[i];
    const priorCenter = route[i - 1]?.center;
    const comparison = !same ? compareContinuity(priorCenter, row, candidates, node.score) : null;
    return {
      layer: i, atQ: String(row.at), positionId: id, center: node.center, status, reason,
      attackIds: row.attacks.map(n => n.id), heldIds: row.held.map(n => n.id), blockedIds,
      continuity: node.gap || unsupportedContinuity.size ? 'UNKNOWN_AFTER_GAP' : row.held.length ? 'SAME_HELD_CONTACT_WITNESS' : 'NO_SHARED_CONTACT',
      unsupportedContinuity: [...unsupportedContinuity],
      transfer: node.movement ? {status: 'UNKNOWN_TRAJECTORY', reason: row.held.length ?
        'ENDPOINTS_SHARE_HELD_CONTACT_WITNESS' : 'ENDPOINTS_WITHOUT_SHARED_CONTACT', releaseGapQ: row.gap} : null,
      localHeatId: row.local.get(node.center) ?? null,
      factCodes: [...new Set(node.pose?.reasonCodes ?? [])],
      comparison,
      exclusions: row.exclusions, candidates, selectedPrefix: costObject(node.score)
    };
  });
  const selectedFrames = Object.fromEntries([...seen].map(id => {
    const center = Number(id.split(':').at(-1));
    return [id, frames.get(center)];
  }));
  for (const segment of segments) segment.heat = activity(rows.slice(segment.startLayer, segment.endLayer + 1).flatMap(r => r.attacks));
  return {hand, globalHeat: heat, localHeat: local, contacts: contacts.map(serialize), layers, segments,
    frames: selectedFrames, score, lossOfContinuity, metrics: {...metrics, elapsedMs: performance.now() - started}};
}

export function analyzePersonalPositionMap(editor, score, locks = {}, options = {}) {
  const profile = readFrameProfile(options.handProfile);
  const {normalized, rejected, blocked} = normalize(editor, score, locks);
  const useHeat = options.useHeat !== false;
  const hands = Object.fromEntries(['R', 'L'].map(hand =>
    [hand, analyzeHand(normalized.filter(note => note.hand === hand), blocked, hand, profile, useHeat)]));
  return {schema: 'play12.personal-pm/1', profile, useHeat, policy: POLICY,
    sourceIssues: {rejected: [...rejected], blocked: [...blocked]}, canonicalAttacks: normalized.length, hands};
}
