const bounds = (groups, bricks) => {
  const ids = [];
  for (const [i, brick] of bricks.entries()) {
    if (brick.start !== ids.length || brick.end < brick.start || brick.end >= groups.length)
      throw new RangeError('Invalid or overlapping brick bounds: ' + (i + 1));
    for (let j = brick.start; j <= brick.end; j++) ids.push(brick.id ?? 'B' + (i + 1));
  }
  if (ids.length !== groups.length) throw new RangeError('The route does not cover every attack group');
  return ids;
};
const distinct = values => [...new Set(values)];
const midiClass = pitch => (pitch % 12 + 12) % 12;
const epsilon = 1e-8; // Same precision as the stage-1 sandbox.
const WIN = {MS01:'SAME_KEY_REATTACK', MS02:'ASCENDING_1_OR_2', MS03:'DESCENDING_1_OR_2',
  MS04:'ONE_REVERSAL', MS05:'AT_LEAST_THREE_SIMULTANEOUS_KEYS', MS06:'EXACT_CHORD_LIBRARY_SET',
  MS07:'ARP_LIBRARY_CONTINUATION', MS08:'TWO_KEYS_STRICT_ALTERNATION', MS09:'UNCLAIMED_DISTINCT_KEYS',
  MS10:'TWO_SIMULTANEOUS_KEYS_NON_OCTAVE', MS11:'TWO_SIMULTANEOUS_KEYS_OCTAVE',
  MS12:'UNCLAIMED_SINGLE_ATTACK'};

function pitchDistances(keys) {
  return keys.slice(1).map((key, index) => key - keys[index]);
}

function makeLibraryIndex(library) {
  const maxChordSize = Math.max(0, ...Object.keys(library.chords).map(key => key.split(':').length - 2));
  const arps = new Map();
  for (const row of library.arps) for (let phase = 0; phase < 3; phase++) for (const direction of [1, -1]) {
    const step = i => direction * row.steps[((phase + direction * i + (direction < 0 ? -1 : 0)) % 3 + 3) % 3];
    const id = [row.hand, row.classes[phase], step(0), step(1)].join(':');
    if (!arps.has(id)) arps.set(id, []);
    arps.get(id).push({row, phase, direction, step});
  }
  return {maxChordSize, arps, chord: (hand, pitches) =>
    library.chords[[hand, midiClass(pitches[0]), ...pitches.map(key => key - pitches[0])].join(':')] ?? []};
}

function patternIndex(groups, patterns) {
  const byGroup = groups.map(() => new Set());
  for (const pattern of patterns) for (const occurrence of pattern.occ) {
    for (let g = occurrence.i; g < occurrence.i + pattern.len; g++) {
      if (!byGroup[g]) throw new RangeError('Stage-1 repeat outside canonical groups: ' + pattern.id);
      byGroup[g].add(pattern.id);
    }
  }
  return byGroup;
}

function normalizeGroups(groups) {
  const ids = new Set();
  let active = [];
  return groups.map((group, i) => {
    if (!Number.isFinite(group.t) || (i && groups[i - 1].t >= group.t) || !group.att.length)
      throw new RangeError('Invalid stage-1 group: ' + i);
    active = active.filter(note => note.end > group.t + epsilon);
    const heldFrom = active.map(n => n.id);
    const attacks = group.att.map(note => {
      if (note.id == null || ids.has(note.id) || !Number.isInteger(note.p) ||
          !Number.isFinite(note.e) || note.e < group.t) throw new RangeError('Invalid canonical attack: ' + note.id);
      ids.add(note.id);
      return {id: note.id, pitch: note.p, line: note.voice ?? null, group: i, time: group.t, end: note.e,
        measure: note.measure ?? null, sourceIds: note.sourceIds ?? null};
    });
    active.push(...attacks);
    return {time: group.t, attacks, heldFrom};
  });
}

function melodicRuns(groups, multi) {
  const streams = new Map();
  for (const group of groups) for (const note of group.attacks) {
    const line = note.line ?? 'unknown:' + note.id;
    if (!streams.has(line)) streams.set(line, []);
    streams.get(line).push(note);
  }
  const runs = [];
  for (const stream of streams.values()) {
    let run = [];
    for (const note of stream) {
      if (multi[note.group]) {
        if (run.length) runs.push(run);
        run = [];
        continue;
      }
      if (run.length && (note.time <= run.at(-1).time || note.time > run.at(-1).end + epsilon)) {
        runs.push(run);
        run = [];
      }
      run.push(note);
    }
    if (run.length) runs.push(run);
  }
  return runs;
}

function collapse(notes, brickIds, register) {
  const elements = [];
  for (const note of notes) {
    const element = elements.at(-1);
    const brick = brickIds[note.group];
    if (element?.key === note.pitch && element.brick === brick) element.notes.push(note);
    else elements.push({key: note.pitch, brick, notes: [note]});
  }
  for (const element of elements) if (element.notes.length > 1)
    element.repetition = register('MS01', element.notes, [element.key]);
  return elements;
}

function matchesArp(elements, pitches, start, localEnd, hand, library) {
  const begin = pitches[start];
  const key = [hand, midiClass(begin), pitches[start + 1] - begin, pitches[start + 2] - pitches[start + 1]].join(':');
  return (library.arps.get(key) ?? []).flatMap(template => {
    let end = start + 1;
    while (end < pitches.length && pitches[end] - pitches[end - 1] === template.step(end - start - 1)) {
      if (elements[end].brick !== elements[end - 1].brick &&
          elements[end].notes[0].group !== elements[end - 1].notes.at(-1).group + 1) break;
      end++;
    }
    if (end <= localEnd) return [];
    const {provenance, options} = template.row;
    return [{end, reference: {provenance, options, phase: template.phase, direction: template.direction}}];
  });
}

function specialized(elements, hand, library, register, excluded, brickEnds) {
  const edges = elements.map(() => []);
  const keys = elements.map(el => el.key);
  const notesAt = (start, end) => elements.slice(start, end).flatMap(el => el.notes);
  const repetitionsAt = (start, end) => elements.slice(start, end).flatMap(el => el.repetition ? [el.repetition] : []);
  const add = (type, start, end, attributes = {}) => {
    const id = register(type, notesAt(start, end), keys.slice(start, end), {
      nested: repetitionsAt(start, end), ...attributes
    });
    edges[start].push({start, end, id, type});
    return id;
  };

  for (let start = 0; start < keys.length; start++) {
    const brick = elements[start].brick;
    if (elements[start].repetition) {
      edges[start].push({start, end: start + 1, id: elements[start].repetition, type: 'MS01'});
    }
    let direction = 0, turns = 0, canStep = true, alternating = true;
    const chordKeys = new Set();
    const chordMatches = [];
    let hadChordDomain = false;
    let end = start;
    for (; end < keys.length && elements[end].brick === brick; end++) {
      const key = keys[end], size = end - start + 1;
      chordKeys.add(key);
      if (canStep && size > 1) {
        const distance = key - keys[end - 1], sign = Math.sign(distance);
        canStep = Math.abs(distance) >= 1 && Math.abs(distance) <= 2;
        if (direction && sign !== direction) turns++;
        direction = sign;
        canStep &&= turns <= 1;
      }
      if (canStep && turns === 0 && size >= 3) add(direction > 0 ? 'MS02' : 'MS03', start, end + 1);
      if (canStep && turns === 1 && size >= 4 && chordKeys.size >= 3) add('MS04', start, end + 1);
      if (size > 2 && key !== keys[start + (end - start) % 2]) alternating = false;
      if (alternating && size >= 4 && chordKeys.size === 2) add('MS08', start, end + 1);
      if (chordKeys.size > library.maxChordSize && !canStep && !alternating) {end++; break;}
      if (chordKeys.size < 3 || chordKeys.size > library.maxChordSize) continue;
      hadChordDomain = true;
      const sorted = [...chordKeys].sort((a, b) => a - b);
      const references = library.chord(hand, sorted);
      if (references.length) chordMatches.push({end: end + 1, references, configuration: sorted});
    }

    if (hadChordDomain && !chordMatches.length)
      excluded.push({criterion:'MS06', firstAttack: elements[start].notes[0].id, brick, reason:'NO_EXACT_CHORD_ROW'});
    for (const match of chordMatches) {
      const {end: localEnd, references: chordReferences, configuration} = match;
      const localId = register('MS06', notesAt(start, localEnd), keys.slice(start, localEnd), {
        library: chordReferences, configuration, nested: repetitionsAt(start, localEnd)
      });
      const last = elements[localEnd - 1].notes.at(-1).group;
      const exit = last === brickEnds.get(brick);
      const adjacent = exit && localEnd < keys.length && elements[localEnd].brick !== brick &&
        elements[localEnd].notes[0].group === last + 1;
      const continuation = adjacent ? matchesArp(elements, keys, start, localEnd, hand, library) : [];
      if (!continuation.length) {
        edges[start].push({start, end: localEnd, id: localId, type: 'MS06'});
        if (exit) excluded.push({criterion:'MS07', candidate:localId,
          reason:adjacent ? 'NO_LIBRARY_CONTINUATION' :
            localEnd === keys.length ? 'NO_NEXT_ELEMENT_IN_CONTINUOUS_LINE' : 'NO_ENTRY_AT_NEXT_BRICK_BOUNDARY'});
        continue;
      }
      // Each reached brick can terminate a branch at the point where the same
      // template stops. No physical positions are merged.
      for (const end of distinct(continuation.map(c => c.end))) add('MS07', start, end, {
        fromMS06: localId, library: continuation.filter(c => c.end === end).map(c => c.reference)
      });
      excluded.push({criterion:'MS06', candidate:localId, reason:'LINKED_AS_MS07'});
    }
  }
  return {edges, add};
}

// A factored set of alternatives, independent for each disjoint melodic run.
// A maximal residual block cannot conceal a complete specialized candidate.
// Pending residuals are merged, so there is only one edge sequence per split.
function partitionRun(elements, edges, add) {
  const n = elements.length;
  for (let start = 0; start < n; start++) {
    let earliestEnd = Infinity;
    let allSingle = true;
    for (let last = start; last < n && elements[last].brick === elements[start].brick; last++) {
      for (const edge of edges[last]) if (edge.type !== 'MS09' && edge.type !== 'MS12' && edge.type !== 'MS01')
        earliestEnd = Math.min(earliestEnd, edge.end);
      allSingle &&= !elements[last].repetition;
      if (last + 1 >= earliestEnd) break;
      if (last === start) {
        if (allSingle) add('MS12', start, last + 1);
      } else add('MS09', start, last + 1);
    }
  }
  const nodes = Array.from({length: 2 * (n + 1)}, () => []);
  const counts = nodes.map(() => 0n);
  counts[2*n] = counts[2*n+1] = 1n;
  const best = counts.map(() => null);
  best[2*n] = best[2*n+1] = [0, 0];
  const fewer = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  for (let start = n - 1; start >= 0; start--) for (const previousResidual of [false, true]) {
    const vertex = 2*start + Number(previousResidual);
    const choices = [];
    for (const edge of edges[start]) {
      const residual = edge.type === 'MS09' || edge.type === 'MS12';
      if (residual && previousResidual && elements[start - 1]?.brick === elements[start].brick) continue;
      const next = 2*edge.end + Number(residual);
      if (!counts[next]) continue;
      const score = [best[next][0] + Number(residual)*(edge.end - start),
        best[next][1] - Number(edge.type === 'MS04')*(edge.end - start)];
      choices.push({edge, next, score});
    }
    choices.sort((a,b) => fewer(a.score,b.score) ? -1 : fewer(b.score,a.score) ? 1 :
      (b.edge.end-a.edge.end) || a.edge.id.localeCompare(b.edge.id));
    for (const {edge, next, score} of choices) {
      nodes[vertex].push({id:edge.id, next, paths:String(counts[next])});
      counts[vertex] += counts[next];
      best[vertex] ??= score;
    }
  }
  const reachable = new Set([0]);
  for (let vertex = 0; vertex < 2*n; vertex++) {
    if (!reachable.has(vertex)) nodes[vertex] = [];
    else for (const edge of nodes[vertex]) reachable.add(edge.next);
  }
  return {nodes, elements:elements.map(el => el.notes.map(n => n.id)), terminal:2*n, paths:String(counts[0])};
}

export function partitionAt(route, ordinal = 0n) {
  let index = BigInt(ordinal);
  if (index < 0n || index >= BigInt(route.partitionCount)) throw new RangeError('Alternative outside route');
  const ids = [...route.fixedStructures];
  for (const graph of route.graphs) {
    const size = BigInt(graph.paths);
    let local = index % size;
    index /= size;
    let vertex = 0;
    while (vertex < graph.terminal) {
      const edge = graph.nodes[vertex].find(e => {
        const paths = BigInt(e.paths);
        if (local < paths) return true;
        local -= paths;
        return false;
      });
      ids.push(edge.id);
      vertex = edge.next;
    }
  }
  return ids.sort((a,b) => route.candidates[a].startGroup - route.candidates[b].startGroup ||
    a.localeCompare(b, 'en', {numeric:true}));
}

export function recognizeBrickStructures(input, library) {
  const start = performance.now();
  const {hand, routes, patterns = [], groups, trackId} = input;
  if (!['L','R'].includes(hand)) throw new RangeError('Analyze one known hand per input');
  const canonical = normalizeGroups(groups);
  const byPattern = patternIndex(groups, patterns);
  const libraryIndex = makeLibraryIndex(library);
  const pitchGroups = canonical.map(group => distinct(group.attacks.map(n => n.pitch)).sort((a,b) => a-b));
  const multi = pitchGroups.map(keys => keys.length > 1);
  const streams = melodicRuns(canonical, multi);

  const result = {schema:'play12.bricks.ms/1', hand, trackId, profile:input.profile ?? null,
    processedAttacks:canonical.reduce((n,g) => n + g.attacks.length, 0), groups:canonical,
    repeatIds: patterns.map(p => p.id),
    routes: routes.map((route, routeIndex) => {
      const started = performance.now();
      const brickIds = bounds(groups, route.bricks);
      const brickEnds = new Map(route.bricks.map(brick => [brickIds[brick.start], brick.end]));
      const candidates = {};
      const fixedStructures = [];
      const excluded = [];
      const register = (type, notes, keys, fields = {}) => {
        const first = notes[0], last = notes.at(-1);
        const id = type + ':' + first.id + ':' + last.id;
        candidates[id] ??= {
          id, type, criterion:WIN[type], startAttack:first.id, endAttack:last.id,
          startGroup:first.group, endGroup:last.group, attackIds:notes.map(note => note.id),
          line:notes.every(note => note.line === first.line) ? first.line : null,
          pitches:keys, distances:pitchDistances(keys),
          brickIds:distinct(notes.map(note => brickIds[note.group])),
          patternIds: distinct(notes.flatMap(note => [...byPattern[note.group]])),
          ...fields
        };
        return id;
      };
      for (let i = 0; i < groups.length; i++) if (multi[i]) {
        const pitches = pitchGroups[i];
        const type = pitches.length >= 3 ? 'MS05' : pitches[1] - pitches[0] === 12 ? 'MS11' : 'MS10';
        // Repeated identical attacks can be grouped across a bar, but not
        // across a pause, a brick boundary or an intervening different layer.
        let end = i + 1;
        const signature = pitches.join(',');
        while (end < groups.length && brickIds[end] === brickIds[i] &&
          pitchGroups[end].join(',') === signature &&
          canonical[end - 1].attacks.some(note => note.end + epsilon >= canonical[end].time)) end++;
        fixedStructures.push(register(type, canonical.slice(i,end).flatMap(g => g.attacks), pitches, {
          attackGroups:canonical.slice(i,end).map(g => g.attacks.map(n => n.id)),
          library:type === 'MS05' ? libraryIndex.chord(hand, pitches) : []
        }));
        i = end - 1;
      }
      const graphs = streams.map(notes => {
        const e = collapse(notes, brickIds, register);
        const {edges,add} = specialized(e, hand, libraryIndex, register, excluded, brickEnds);
        return partitionRun(e, edges, add);
      });
      const partitionCount = String(graphs.reduce((total, graph) => total * BigInt(graph.paths), 1n));
      const result = {id:route.id ?? 'route-' + (routeIndex + 1), label:route.label,
        bricks:route.bricks.map((brick, i) => ({...brick,id:brickIds[brick.start] ?? 'B'+(i+1)})),
        stageOneSpecialGroups:route.steps ? route.steps.flatMap((step,i) => step.special ? [i] : []) :
          route.specialGroupIndices ?? null,
        fixedStructures, candidates, excluded, graphs, partitionCount};
      result.defaultPartition = partitionAt(result);
      const offered = new Set([...fixedStructures,...graphs.flatMap(graph => graph.nodes.flat().map(edge => edge.id))]);
      const related = new Set(Object.values(candidates).flatMap(c => [...(c.nested ?? []), c.fromMS06]));
      result.unofferedCandidates = Object.keys(candidates).filter(id => !offered.has(id) && !related.has(id))
        .map(id => ({id, reason:'NO_COMPLETE_PARTITION_FROM_CANDIDATE'}));
      result.elapsedMs = performance.now() - started;
      return result;
    })};
  return {...result, elapsedMs:performance.now() - start};
}
