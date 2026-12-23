const q = value => String(value);

function context(layers, active, start, end) {
  const at = layers[start][0].start;
  const describe = notes => (notes ?? []).map(n => ({
    id: n.id, key: n.key, startQ: q(n.start.sub(at)), endQ: q(n.end.sub(at))
  }));
  return {
    entry: describe(layers[start - 1]),
    exit: describe(layers[end + 1]),
    heldAtEntry: describe(active[start].filter(n => n.start.cmp(at) < 0)),
    carriedToExit: describe(active[end].filter(n => !layers[end + 1] || n.end.cmp(layers[end + 1][0].start) > 0))
  };
}

export function exactPatterns(hand, layers, active) {
  const shapes = layers.map(layer => JSON.stringify(layer.map(n => [n.key, q(n.end.sub(n.start))])));
  const gaps = layers.map((layer, i) => i ? q(layer[0].start.sub(layers[i - 1][0].start)) : null);
  const buckets = new Map(), found = [];
  let comparisons = 0;
  const append = (map, token, start) => {
    if (!map.has(token)) map.set(token, []);
    map.get(token).push(start);
  };
  shapes.forEach((shape, start) => append(buckets, shape, start));
  const pending = [...buckets.values()].map(starts => ({starts, size: 1, attacks: layers[starts[0]].length}));
  while (pending.length) {
    const {starts, size, attacks} = pending.pop();
    if (starts.length < 2) continue;
    const extensions = new Map();
    for (const start of starts) {
      const next = start + size;
      comparisons++;
      if (next < layers.length) append(extensions, JSON.stringify([gaps[next], shapes[next]]), start);
    }
    const canExtendRight = [...extensions.values()].some(list => list.length === starts.length);
    const first = starts[0];
    const canExtendLeft = first > 0 && starts.every(start =>
      start > 0 && shapes[start - 1] === shapes[first - 1] && gaps[start] === gaps[first]);
    if (attacks >= 4 && !canExtendRight && !canExtendLeft) {
      found.push({starts, size, attacks});
    }
    for (const list of extensions.values()) {
      if (list.length > 1) pending.push({starts: list, size: size + 1, attacks: attacks + layers[list[0] + size].length});
    }
  }
  found.sort((a, b) => b.attacks - a.attacks || a.starts[0] - b.starts[0] || b.size - a.size);
  const patterns = found.map(({starts, size, attacks}, i) => ({
    id: `PR:${hand}:${i + 1}`, attacks, layers: size,
    events: layers.slice(starts[0], starts[0] + size).map(layer => ({
      offsetQ: q(layer[0].start.sub(layers[starts[0]][0].start)),
      attacks: layer.map(n => ({key: n.key, durationQ: q(n.end.sub(n.start))}))
    })),
    occurrences: starts.map(start => ({
      startLayer: start, endLayer: start + size - 1,
      attackIds: layers.slice(start, start + size).flatMap(layer => layer.map(n => n.id)),
      context: context(layers, active, start, start + size - 1)
    }))
  }));
  return {patterns, comparisons};
}
