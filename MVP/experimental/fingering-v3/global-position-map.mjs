import {assessPose, white} from '../fingering-v2/model.mjs';
import {layersFor} from '../fingering-v2/structures.mjs';
import {keys, experimentalProfile} from '../fingering-v21/profile.mjs';
import {exactPatterns} from './global-patterns.mjs';

// MS × PM Registry §13. The mirror is a proposal generator, not evidence for LH.
const bands = [['BASE', 0, 7], ['ADAPTATION', -1, 9], ['EXTENSION', -3, 9]];
const coverage = (hand, referenceKey, key) => {
  const offset = (key - referenceKey) * (hand === 'L' ? -1 : 1);
  return bands.find(([, low, high]) => offset >= low && offset <= high)?.[0] ?? null;
};

function layerState(layers) {
  let held = [];
  return layers.map(layer => {
    held = held.filter(n => n.end.cmp(layer[0].start) > 0).concat(layer);
    return held;
  });
}

function activity(notes) {
  const heat = {};
  for (const n of notes) heat[n.key] = (heat[n.key] ?? 0) + 1;
  return heat;
}

function centralization(rows) {
  const byKey = {};
  for (const row of rows) for (const event of row.centralization) {
    const totals = byKey[event.key] ??= {};
    totals[event.status] = (totals[event.status] ?? 0) + 1;
  }
  return {status: 'UNKNOWN_CENTER_TO_CONFIGURATION', rankingContribution: null, byKey};
}

function layerEvidence(notes, hand, profile, metrics, reusePose, memo) {
  const order = notes.toSorted((a, b) => a.key - b.key);
  const signature = JSON.stringify(order.map(n => [n.key, n.lock ?? null]));
  if (reusePose && memo.has(signature)) {
    metrics.poseCacheHits++;
    return memo.get(signature);
  }
  const attacksById = new Map(order.map((n, i) => [n.id, i]));
  const central = order.map(() => ({confirmed: new Set(), practical: new Set(), unknown: new Set()}));
  const pose = [];
  let known = false, practical = false, unknown = false;
  function enumerate(index, used) {
    if (index === order.length) {
      metrics.poseChecks++;
      const result = assessPose(hand, pose, profile);
      if (result.reason) return;
      const tier = result.unknown || pose.length < 2 ? 'unknown' :
        result.discomfort ? 'practical' : 'confirmed';
      if (tier === 'unknown') unknown = true;
      else if (tier === 'practical') practical = true;
      else known = true;
      for (const n of pose) if (n.finger >= 2 && n.finger <= 4) {
        central[attacksById.get(n.id)][tier].add(n.finger);
      }
      return;
    }
    const note = order[index];
    for (const finger of note.lock == null ? [1, 2, 3, 4, 5] : [note.lock]) {
      if (used.has(finger)) continue;
      used.add(finger);
      pose.push({...note, finger});
      enumerate(index + 1, used);
      pose.pop();
      used.delete(finger);
    }
  }
  enumerate(0, new Set());
  const status = known ? 'LOCAL_COMFORT_WITNESS' : unknown ? 'UNKNOWN' :
    practical ? 'LOCAL_PRACTICAL_WITNESS' : 'NO_LOCAL_WITNESS';
  const evidence = {status, centralByKey: Object.fromEntries(order.map((n, i) => [
    n.key, Object.fromEntries(Object.entries(central[i]).map(([kind, fingers]) =>
      [kind, [...fingers].sort((a, b) => a - b)]))
  ]))};
  if (reusePose) memo.set(signature, evidence);
  return evidence;
}

const compare = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};
const sum = (a, b) => a.map((v, i) => v + b[i]);
const links = rows => [...new Set(rows.flatMap(row => row.patternIds))];
const boundary = (from, to, previous, current, at) => {
  if (from.id === to.id && from.referenceKey != null) return {type: 'RETAIN_OR_ADAPT', status: 'OPEN'};
  if (from.referenceKey == null || to.referenceKey == null) return {type: 'UNCOVERED', status: 'OPEN'};
  const held = current.filter(n => n.start.cmp(at) < 0);
  return {type: held.length ? 'TRANSFER_WITH_CONTACTS' : 'TRANSFER_AFTER_RELEASE',
    status: 'OPEN', heldIds: held.map(n => n.id),
    priorEndQs: previous.map(n => String(n.end))};
};

function representative(rows, metrics, keepGeometricReference = false) {
  let nodes = [];
  // The secondary route exposes the old zone-only bias for comparison.
  // The primary route is a technical representative of open alternatives.
  const cost = node => keepGeometricReference
    ? [Number(node.id == null), Number(node.zone === 'EXTENSION'), Number(node.zone === 'ADAPTATION'), 0]
    : [Number(node.id == null), 0];
  rows.forEach((row, i) => {
    nodes = row.candidates.map(candidate => {
      if (!i) return {candidate, cost: cost(candidate), previous: null};
      let best;
      for (const previous of nodes) {
        metrics.graphLinks++;
        const step = cost(candidate);
        step[keepGeometricReference ? 3 : 1] = Number(previous.candidate.id !== candidate.id);
        const score = sum(previous.cost, step);
        if (!best || compare(score, best.cost) < 0) best = {candidate, cost: score, previous};
      }
      return best;
    });
  });
  const result = [];
  if (!nodes.length) return result;
  let node = nodes.reduce((best, n) => compare(n.cost, best.cost) < 0 ? n : best);
  while (node) {
    result.push(node.candidate.id);
    node = node.previous;
  }
  return result.reverse();
}

function segments(route, rows, layers, active) {
  const result = [];
  for (let start = 0; start < route.length;) {
    let end = start + 1;
    while (end < route.length && route[end] === route[start]) end++;
    const candidate = rows[start].candidates.find(c => c.id === route[start]);
    result.push({
      positionId: candidate.id, referenceKey: candidate.referenceKey,
      center: null, centerStatus: 'UNMAPPED_INDIVIDUAL_CENTER', startLayer: start, endLayer: end - 1,
      attackIds: layers.slice(start, end).flatMap(layer => layer.map(n => n.id)),
      heat: activity(layers.slice(start, end).flat()),
      centralization: centralization(rows.slice(start, end)),
      patternIds: links(rows.slice(start, end)),
      zones: rows.slice(start, end).map(row => row.candidates.find(c => c.id === candidate.id).zone),
      boundary: start ? {
        ...boundary(rows[start - 1].candidates.find(c => c.id === route[start - 1]),
          candidate, active[start - 1], active[start], layers[start][0].start),
        previousPositionId: route[start - 1],
        previousReferenceStillCovers: rows[start].candidates.some(c => c.id != null && c.id === route[start - 1]),
        nextReferenceCoveredPrevious: rows[start - 1].candidates.some(c => c.id != null && c.id === candidate.id),
        selectionReason: candidate.id == null ? 'NO_COVERAGE_IN_PROPOSAL_GRAPH' :
          rows[start].candidates.some(c => c.id != null && c.id === route[start - 1]) ?
            'REPRESENTATIVE_ROUTE_WITH_CONTINUATION_AVAILABLE' : 'PREVIOUS_REFERENCE_OUTSIDE_DOMAIN',
        physicalNecessity: 'UNKNOWN'
      } : null
    });
    start = end;
  }
  const seen = new Set();
  for (const s of result) {
    s.return = s.positionId != null && seen.has(s.positionId);
    if (s.positionId != null) seen.add(s.positionId);
  }
  return result;
}

function alternatives(route, rows, primary, layers) {
  const spans = [];
  for (const segment of primary) {
    const windows = new Map();
    for (let i = segment.startLayer; i <= segment.endLayer; i++) {
      for (const candidate of rows[i].candidates) {
        if (candidate.id == null || candidate.id === segment.positionId) continue;
        if (!windows.has(candidate.id)) windows.set(candidate.id, []);
        const ranges = windows.get(candidate.id);
        if (ranges.at(-1)?.endLayer === i - 1) ranges.at(-1).endLayer = i;
        else ranges.push({startLayer: i, endLayer: i});
      }
    }
    for (const [positionId, ranges] of windows) for (const window of ranges) {
      const {startLayer, endLayer} = window;
      const before = route[startLayer - 1] ?? null, after = route[endLayer + 1] ?? null;
      spans.push({...window, positionId, before, after, status: 'OPEN',
        reason: before && before === after ? 'DEPART_AND_RETURN' :
          after === positionId && before !== after ? 'EARLIER_BOUNDARY' :
          before === positionId && after !== before ? 'LATER_BOUNDARY' : 'ALTERNATIVE_COVERAGE',
        entryHeld: rows[startLayer].heldIds, exitHeld: rows[endLayer + 1]?.heldIds ?? [],
        heat: activity(layers.slice(startLayer, endLayer + 1).flat()),
        centralization: centralization(rows.slice(startLayer, endLayer + 1)),
        patternIds: links(rows.slice(startLayer, endLayer + 1))});
    }
  }
  return spans;
}

const contextSignature = context => JSON.stringify(Object.values(context).map(notes =>
  notes.map(({key, startQ, endQ}) => [key, startQ, endQ])));

function repeatRoutes(patterns, initialRoute, rows, synchronize) {
  const route = [...initialRoute], reserved = new Map(), decisions = [];
  for (const pattern of patterns) {
    const available = pattern.occurrences.map(o => route.slice(o.startLayer, o.endLayer + 1));
    const unique = new Map(available.map(path => [JSON.stringify(path), path]));
    const shared = [...unique.values()].filter(path => !path.includes(null) && pattern.occurrences.every(o =>
      path.every((id, offset) => rows[o.startLayer + offset].candidates.some(c => c.id === id))));
    const possibleRoutes = shared.map(path => [...path]);
    for (const [i, occurrence] of pattern.occurrences.entries()) {
      occurrence.route = available[i];
      occurrence.routeStatus = synchronize ? 'OPEN' : 'NOT_SYNCHRONIZED';
    }
    const source = pattern.occurrences[0];
    const commonDomains = available[0].map((_, offset) => rows[source.startLayer + offset].candidates
      .map(c => c.id).filter(id => id != null && pattern.occurrences.every(o =>
        rows[o.startLayer + offset].candidates.some(c => c.id === id))));
    const commonConstantRoutes = (commonDomains[0] ?? []).filter(id =>
      commonDomains.every(domain => domain.includes(id))).map(id => Array(pattern.layers).fill(id));
    for (const path of commonConstantRoutes) if (!unique.has(JSON.stringify(path))) possibleRoutes.push(path);
    const contexts = pattern.occurrences.map(o => JSON.stringify([
      contextSignature(o.context), route[o.startLayer - 1] ?? null, route[o.endLayer + 1] ?? null
    ]));
    const sameContext = contexts.every(c => c === contexts[0]);
    const changes = values => values.slice(1).filter((value, i) => value !== values[i]).length;
    const rejectedProposals = [];
    const rejection = (reason, path) => { rejectedProposals.push({reason, path}); return false; };
    const combined = possibleRoutes.find(path => {
      const proposed = new Map();
      for (const o of pattern.occurrences) {
        const before = route[o.startLayer - 1], after = route[o.endLayer + 1];
        const from = route.slice(o.startLayer, o.endLayer + 1);
        if (!sameContext && (path[0] !== from[0] || path.at(-1) !== from.at(-1))) return rejection('BOUNDARY_CONTEXT_CHANGED', path);
        if (changes([before, ...path, after]) > changes([before, ...from, after])) return rejection('WOULD_ADD_UNVERIFIED_CHANGES', path);
        for (let j = 0; j < path.length; j++) {
          const i = o.startLayer + j;
          if ((reserved.has(i) && reserved.get(i) !== path[j]) ||
              (proposed.has(i) && proposed.get(i) !== path[j])) return rejection('OVERLAPPING_PROPOSAL', path);
          proposed.set(i, path[j]);
        }
      }
      return true;
    });
    let outcome = 'DISABLED';
    if (synchronize) {
      outcome = !possibleRoutes.length ? 'NO_COMMON_PROPOSAL' :
        !combined ? sameContext ? 'OVERLAP_OR_COVERAGE_CONFLICT' : 'CONTEXT_OR_ROUTE_CONFLICT' : 'SHARED_POSITIONAL_PROPOSAL';
      if (combined) for (const occurrence of pattern.occurrences) {
        for (let j = 0; j < combined.length; j++) {
          const i = occurrence.startLayer + j;
          reserved.set(i, combined[j]);
          route[i] = combined[j];
        }
        occurrence.routeStatus = 'SHARED_PROVISIONAL';
      }
    }
    decisions.push({patternId: pattern.id, outcome,
      commonDomains, sharedProposals: possibleRoutes, rejectedProposals, applied: outcome === 'SHARED_POSITIONAL_PROPOSAL' ? combined : null,
      referenceLayer: source.startLayer, contextEqual: sameContext, transitionStatus: 'UNVERIFIED'});
  }
  for (const pattern of patterns) for (const occurrence of pattern.occurrences)
    occurrence.route = route.slice(occurrence.startLayer, occurrence.endLayer + 1);
  return {route, decisions};
}

export function globalPositionMap(contacts, hand, profile, {recognize = true, synchronize = false} = {}) {
  const layers = layersFor(contacts), active = layerState(layers);
  const {patterns, comparisons} = recognize ? exactPatterns(hand, layers, active) : {patterns: [], comparisons: 0};
  const metrics = {patternComparisons: comparisons, poseChecks: 0, poseCacheHits: 0, coverageChecks: 0, graphLinks: 0};
  const byId = new Map(), memo = new Map();
  const patternIds = layers.map(() => new Set());
  for (const pattern of patterns) for (const o of pattern.occurrences)
    for (let i = o.startLayer; i <= o.endLayer; i++) patternIds[i].add(pattern.id);
  const heat = activity(contacts);
  const rows = layers.map((layer, i) => {
    const used = [...new Set(active[i].map(n => n.key))];
    const evidence = layerEvidence(active[i], hand, profile, metrics, synchronize && profile === experimentalProfile, memo);
    const candidates = [];
    if (evidence.status !== 'NO_LOCAL_WITNESS') for (const referenceKey of keys) {
      const zones = used.map(key => coverage(hand, referenceKey, key));
      metrics.coverageChecks++;
      if (zones.includes(null)) continue;
      const id = `PP:${hand}:${referenceKey}`;
      const zone = zones.includes('EXTENSION') ? 'EXTENSION' : zones.includes('ADAPTATION') ? 'ADAPTATION' : 'BASE';
      candidates.push({id, referenceKey, zone});
      if (!byId.has(id)) byId.set(id, {
        id, referenceKey, hand,
        center: null, centerStatus: 'UNMAPPED_INDIVIDUAL_CENTER',
        referenceMeaning: hand === 'R' ? 'LEFT_BASE_BOUNDARY' : 'RIGHT_BASE_BOUNDARY_MIRRORED',
        envelopeSource: hand === 'R' ? 'MS_PM_13' : 'UNVERIFIED_MIRROR',
        envelope: Object.fromEntries(bands.map(([band, low, high]) => [
          band, hand === 'R' ? [referenceKey + low, referenceKey + high] :
            [referenceKey - high, referenceKey - low]
        ]))
      });
    }
    const reason = evidence.status === 'NO_LOCAL_WITNESS' ? 'NO_LOCAL_PROFILE_WITNESS' :
      candidates.length ? null : 'OUTSIDE_PROPOSAL_ENVELOPE';
    if (!candidates.length) candidates.push({id: null, referenceKey: null, zone: 'OUTSIDE_MODEL'});
    return {
      layer: i, atQ: String(layer[0].start), intervalQ: i ? String(layer[0].start.sub(layers[i - 1][0].start)) : null, attackIds: layer.map(n => n.id),
      heldIds: active[i].filter(n => n.start.cmp(layer[0].start) < 0).map(n => n.id),
      requiredKeys: used,
      centralization: layer.map(n => {
        const fingers = evidence.centralByKey[n.key];
        const status = fingers.confirmed.length ? 'LOCAL_PAIR_WITNESS' :
          fingers.unknown.length ? 'UNKNOWN' : fingers.practical.length ? 'PRACTICAL_ONLY' : 'NO_LOCAL_WITNESS';
        return {id: n.id, key: n.key, fingers, status,
          reason: status === 'UNKNOWN' ? active[i].length === 1 ? 'NO_SPATIAL_ANCHORS' : 'PROFILE_GEOMETRY_UNMEASURED' : null,
          positionSpecific: false};
      }),
      patternIds: [...patternIds[i]], evidence, candidates, reason,
      geometry: hand === 'L' || used.some(key => !white(key)) ? 'UNKNOWN' : 'EXPERIMENTAL'
    };
  });
  const original = representative(rows, metrics);
  const geometricReference = representative(rows, metrics, true);
  const {route, decisions} = repeatRoutes(patterns, original, rows, synchronize && recognize);
  const primary = segments(route, rows, layers, active);
  return {
    hand, heat, centralization: centralization(rows), positions: [...byId.values()], rows, primary,
    alternatives: alternatives(route, rows, primary, layers),
    alternativeRoutes: [{basis: 'GEOMETRIC_REFERENCE_FOR_AUDIT',
      segments: segments(geometricReference, rows, layers, active)}],
    graph: {encoding: 'LAYER_CANDIDATES_WITH_OPEN_BOUNDARIES', physicalTransitionsVerified: false},
    patterns, repeatDecisions: decisions, metrics,
    ranking: ['UNCOVERED', 'FEWEST_REFERENCE_CHANGES_FOR_DISPLAY', 'STABLE_ENUMERATION'],
    comfortComparison: 'UNKNOWN_NO_CALIBRATED_CENTER_OR_TRAJECTORY',
    verdict: 'PROVISIONAL_REPRESENTATIVE', provenance: 'GLOBAL_POSITION_MAP_V03_STAGE_I_CORRECTION'
  };
}
