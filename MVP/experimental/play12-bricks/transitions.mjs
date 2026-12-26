const TR_CODES = ['TR01', 'TR02', 'TR03', 'TR04'];
const TR_EPSILON = 1e-8; // Canonical stage-1 sandbox time precision.
const trStatus = (status, reasons, evidence = {}) => ({status, reasons, ...evidence});
const trPossible = (reasons, evidence) => trStatus('POTENTIAL', reasons, evidence);
const trExcluded = (...reasons) => trStatus('EXCLUDED', reasons);
const trUnknown = (...reasons) => trStatus('UNDETERMINED', reasons);

function trPositionState(from, to) {
  if (from == null || to == null) return trUnknown('POSITION_NOT_DETERMINED');
  if (from === to) return trExcluded('NO_PHYSICAL_POSITION_CHANGE');
  return null;
}

function trAttackKeys(attacks) {
  const grouped = new Map();
  for (const attack of attacks) {
    if (!grouped.has(attack.pitch)) grouped.set(attack.pitch, []);
    grouped.get(attack.pitch).push(attack.id);
  }
  return [...grouped].sort((a,b) => a[0] - b[0])
    .map(([key, attackIds]) => ({key, attackIds}));
}

function trCombinations(outgoing, incoming) {
  return trAttackKeys(outgoing.attacks).flatMap(from =>
    trAttackKeys(incoming.attacks).map(to => {
      const delta = to.key - from.key;
      return {from, to, delta, direction:delta > 0 ? 'RIGHT' : delta < 0 ? 'LEFT' : 'SAME_KEY',
        distance:Math.abs(delta)};
    }));
}

function trIndexedReach(frame) {
  if (!frame) return () => 'NO_PROFILE_EVIDENCE';
  const reachable = new Set(frame.reachableOffsets);
  return (center, pitch) => {
    if (center == null) return 'UNKNOWN_POSITION';
    const offset = pitch - center;
    if (offset < frame.outer[0] || offset > frame.outer[1]) return 'OUTSIDE_POSITION_FRAME';
    return reachable.has(offset) ? 'REACHABLE_IN_MODEL' : 'NO_PROFILE_EVIDENCE';
  };
}

function trContinuousHolds(group, attacks, from, to, reach) {
  return group.heldFrom.map(id => {
    const contact = attacks.get(id);
    if (!contact) throw RangeError('Unknown stage-1 held contact: ' + id);
    if (contact.time >= group.time - TR_EPSILON || contact.end <= group.time + TR_EPSILON) return null;
    return {attackId:id, key:contact.pitch, onset:contact.time, end:contact.end,
      sourceIds:contact.sourceIds ?? null, outgoingReach:reach(from,contact.pitch),
      incomingReach:reach(to,contact.pitch)};
  }).filter(Boolean);
}

function trRestrictedCrossing(combinations, direction, position, continuity) {
  const decisions = combinations.map((pair, i) => {
    const reasons = [];
    if (pair.distance === 0) reasons.push('NO_KEY_MOVEMENT');
    else {
      if (pair.direction !== direction) reasons.push('DIRECTION_INCOMPATIBLE');
      if (pair.distance > 4) reasons.push('DISTANCE_ABOVE_FOUR_SEMITONES');
    }
    return {combination:i, reasons, matchesDirectionAndDistance:reasons.length === 0};
  });
  const matches = decisions.filter(row => row.matchesDirectionAndDistance).map(row => row.combination);
  if (!matches.length) return {...trExcluded('NO_MATCHING_KEY_COMBINATION'), combinations:decisions};
  const result = position ?? (continuity.blocked
    ? trExcluded('HELD_KEY_OUTSIDE_ONE_POSITION_FRAME')
    : trPossible(['DIRECTION_AND_DISTANCE_MATCH', ...continuity.conditions], {
      combinationIndices:matches
    }));
  return {...result, combinations:decisions};
}

function trAssessBoundary(outgoing, incoming, left, right, attacks, hand, reach) {
  const combinations = trCombinations(outgoing, incoming);
  const holds = trContinuousHolds(incoming, attacks, left.c, right.c, reach);
  const position = trPositionState(left.c, right.c);
  const outside = hold => [hold.outgoingReach,hold.incomingReach].includes('OUTSIDE_POSITION_FRAME');
  const both = hold => hold.outgoingReach === 'REACHABLE_IN_MODEL' && hold.incomingReach === 'REACHABLE_IN_MODEL';
  const continuity = {
    blocked:holds.some(outside),
    conditions:holds.length ? ['CONTINUOUS_HOLDS_REQUIRE_CHECK',
      ...holds.some(hold => !both(hold)) ? ['HELD_KEY_REACH_UNCONFIRMED'] : []] : ['NO_CONTINUOUS_HOLDS']
  };
  const holdChecks = holds.map(hold => ({
    attackId:hold.attackId, key:hold.key,
    ...(outside(hold) ? trExcluded('HELD_KEY_OUTSIDE_ONE_POSITION_FRAME') :
      both(hold) ? trPossible(['HELD_KEY_REACHABLE_IN_BOTH_FRAMES']) :
      trUnknown('HELD_KEY_REACH_NOT_ESTABLISHED_IN_BOTH_FRAMES'))
  }));
  const eligibleHolds = holdChecks.filter(hold => hold.status === 'POTENTIAL');
  const mechanisms = {
    TR01:position ?? (continuity.blocked ? trExcluded('HELD_KEY_OUTSIDE_ONE_POSITION_FRAME') :
      trPossible(['DISTANCE_NOT_A_FILTER', ...continuity.conditions])),
    TR02:trRestrictedCrossing(combinations, hand === 'R' ? 'RIGHT' : 'LEFT', position, continuity),
    TR03:trRestrictedCrossing(combinations, hand === 'R' ? 'LEFT' : 'RIGHT', position, continuity),
    TR04:{...(!holds.length ? trExcluded('NO_CONTINUOUS_HELD_CONTACT') : position ?? (
      continuity.blocked ? trExcluded('HELD_KEY_OUTSIDE_ONE_POSITION_FRAME') :
      eligibleHolds.length ? trPossible(['HELD_KEY_REACHABLE_IN_BOTH_FRAMES', ...continuity.conditions],
        {heldAttackIds:eligibleHolds.map(hold => hold.attackId)}) :
      trUnknown('HELD_KEY_REACH_NOT_ESTABLISHED_IN_BOTH_FRAMES'))), holds:holdChecks}
  };
  const potential = TR_CODES.filter(code => mechanisms[code].status === 'POTENTIAL');
  return {combinations, holds, mechanisms, potential,
    problematic:potential.length === 0,
    hasUndeterminedChecks:TR_CODES.some(code => mechanisms[code].status === 'UNDETERMINED'),
    lastAttackTime:outgoing.time,
    boundaryTime:incoming.time,
    outgoingAttacks:outgoing.attacks.map(({id,pitch,time,end}) => ({id,pitch,time,end})),
    incomingAttacks:incoming.attacks.map(({id,pitch,time,end}) => ({id,pitch,time,end}))};
}

function trSummary(boundaries) {
  const summary = {
    boundaries:boundaries.length,
    potentialByCode:Object.fromEntries(TR_CODES.map(code => [code,0])),
    uniqueMechanism:0, multipleMechanisms:0, problematic:0, withHolds:0, withUndeterminedChecks:0,
    distanceDistribution:{}, combinations:0
  };
  for (const boundary of boundaries) {
    for (const code of boundary.potential) summary.potentialByCode[code]++;
    summary.uniqueMechanism += Number(boundary.potential.length === 1);
    summary.multipleMechanisms += Number(boundary.potential.length > 1);
    summary.problematic += Number(boundary.problematic);
    summary.withHolds += Number(boundary.holds.length > 0);
    summary.withUndeterminedChecks += Number(boundary.hasUndeterminedChecks);
    for (const {distance} of boundary.combinations) {
      summary.combinations++;
      summary.distanceDistribution[distance] = (summary.distanceDistribution[distance] ?? 0) + 1;
    }
  }
  return summary;
}

export function analyzeBrickTransitions({hand, groups, routes, frame}) {
  if (hand !== 'R' && hand !== 'L') throw RangeError('One known hand is required');
  const started = performance.now();
  const attacks = new Map(groups.flatMap(group => group.attacks.map(attack => [attack.id, attack])));
  const centers = [...new Set(routes.flatMap(route => route.bricks.map(brick => brick.c)).filter(center => center != null))];
  const reach = trIndexedReach(frame);
  const physical = center => ({center, id:center == null ? null : 'P' + (centers.indexOf(center) + 1)});
  const mapped = routes.map(route => {
    const start = performance.now();
    const boundaries = route.bricks.slice(1).map((right, i) => {
      const left = route.bricks[i];
      const outgoing = groups[left.end], incoming = groups[right.start];
      if (!outgoing || !incoming || left.end + 1 !== right.start) throw RangeError('Nonadjacent brick bounds');
      return {id:route.id + ':TR:' + (i + 1), routeId:route.id, hand,
        fromBrickId:left.id, toBrickId:right.id, fromGroup:left.end, toGroup:right.start,
        fromPosition:physical(left.c), toPosition:physical(right.c),
        ...trAssessBoundary(outgoing, incoming, left, right, attacks, hand, reach)};
    });
    return {id:route.id, label:route.label, boundaries, summary:trSummary(boundaries), elapsedMs:performance.now()-start};
  });
  return {schema:'play12.bricks.tr/1', hand, frameEvidence:frame ? 'STAGE_ONE_PROFILE_REACH_MODEL' : 'UNAVAILABLE',
    routes:mapped, elapsedMs:performance.now()-started};
}
