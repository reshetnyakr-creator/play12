import chord from './data/chord.json' with {type:'json'};
import arpeggio from './data/arpeggio.json' with {type:'json'};
import interval from './data/interval.json' with {type:'json'};
import manifest from './data/manifest.json' with {type:'json'};

export const pitchClass = key => ((key % 12) + 12) % 12;
const code = value => '0123456789XY'.indexOf(value);
const pitches = cell => cell.split(/\s*[–-]\s*/).map(code);
const sequence = cell => cell?.match(/[1-5](?:[–-][1-5])+/)?.[0]?.split(/[–-]/).map(Number);
const pairs = cell => [...(cell ?? '').matchAll(/[1-5]–[1-5]/g)].map(match => match[0]);
const chordKey = (hand, keys) => JSON.stringify([hand, keys.map(pitchClass), keys.map(k => k - keys[0])]);
const provenance = (lib, sheet, row, source, status) => ({
  sheetId:sheet.gid, rowId:row[0], source, status, ...manifest.libraries[lib.kind]
});
const chordIndex = new Map();
for (const sheet of chord.sheets) for (const row of sheet.rows) {
  const keys = row[4].split(/\s+–\s+/).map(note => {
    const [, step, sign, octave] = note.match(/^([A-G])([♯♭#b]?)(-?\d+)$/) ?? [];
    if (!step) throw Error('Invalid chord pitch ' + note);
    return 12 * (+octave + 1) + {C:0,D:2,E:4,F:5,G:7,A:9,B:11}[step]
      + (sign ? ('♯#'.includes(sign) ? 1 : -1) : 0);
  });
  const stored = sequence(row[7]);
  if (keys.some((key, i) => pitchClass(key) !== pitches(row[5])[i] || (i && key <= keys[i-1]))
    || keys.length !== stored.length) throw Error('Invalid chord row ' + row[0]);
  const comments = row[9] ?? '';
  const variants = comments.includes('предпочтительнее') ? [[1,2,5],[1,3,5]]
    : comments.includes('этот удобнее') ? [sequence(comments)]
    : comments.includes('удобны оба') ? [stored,...[...comments.matchAll(/[1-5](?:[–-][1-5]){2}/g)]
      .map(match=>sequence(match[0])).filter(candidate=>String(candidate)!==String(stored))] : [stored];
  if (comments && variants.length === 1 && !comments.includes('этот удобнее')) throw Error('Unparsed chord comment '+row[0]);
  const key = chordKey(sheet.hand, keys);
  const candidates = chordIndex.get(key) ?? [];
  variants.forEach((fingers, rank) => candidates.push({fingers, rank,
    provenance:provenance(chord, sheet, row, comments ? 'H/J' : 'H', row[8])}));
  chordIndex.set(key, candidates);
}
export const lookupChord = (hand, keys) => chordIndex.get(chordKey(hand, keys)) ?? [];

export const arpeggios = arpeggio.sheets.flatMap(sheet => sheet.rows.map(row => ({
  id:row[0], hand:sheet.hand, classes:pitches(row[4]).slice(0,3),
  steps:row[5].split('–').map(Number), cycle:sequence(row[8]),
  up:sequence(row[9]), down:sequence(row[10]),
  provenance:provenance(arpeggio,sheet,row,'I–K',row[16]),
  alternatives:(row[13] ?? '').split(' | ').filter(Boolean).map(raw => {
    const [source, body] = raw.split(': ');
    const start = sequence(body.match(/старт ([1-5–]+)/)?.[1]);
    const cycle = body.includes('не повторять автоматически') ? undefined
      : sequence(body.match(/цикл ([1-5–]+)/)?.[1] ?? (!start ? body : undefined));
    const down = sequence(body.match(/↓ ([1-5–]+)/)?.[1]);
    if (!start && !cycle && !down) throw Error('Unparsed arpeggio alternative '+raw);
    return {start, cycle, down, partial:true, provenance:provenance(arpeggio,sheet,row,source,row[16])};
  })
})));

const intervalIndex = new Map();
for (const sheet of interval.sheets) for (const row of sheet.rows) {
  const candidates = new Map();
  sheet.header.slice(5,15).forEach((pair, i) => {
    const value = row[27+i];
    const rank = [16,17,18,19].findIndex(column => pairs(row[column]).includes(pair));
    candidates.set(pair,{pair:sequence(pair), P97cost:value === '—' ? null : Number(value),
      rank:rank < 0 || rank === 3 ? 'OUTSIDE_MODEL' : 'P'+(rank+1), handEvidence:row[5+i],
      confidence:'UNKNOWN', provenance:provenance(interval,sheet,row,'P97 v0.2',row[26]), geometry:row[4]});
  });
  const ordered = Object.fromEntries([['static',15],['up',20],['down',21]].map(([mode,column])=>
    [mode,pairs(row[column]).map(pair=>candidates.get(pair))]));
  const indexed = Object.fromEntries(Object.entries(ordered).map(([mode,list])=>
    [mode,new Map(list.map(candidate=>[candidate.pair[0]*10+candidate.pair[1],candidate]))]));
  intervalIndex.set([sheet.hand, Number(row[1]), code(row[2])].join(':'),{ordered,indexed});
}
export function lookupInterval(hand, lower, upper, mode='static', fixedLower, fixedUpper, availableLower, availableUpper) {
  const entry = intervalIndex.get([hand, upper-lower, pitchClass(lower)].join(':'));
  if (!entry?.ordered[mode]) return [];
  return entry.ordered[mode].filter(({pair:[a,b]}) =>
    (fixedLower == null || fixedLower === a) && (fixedUpper == null || fixedUpper === b) &&
    (!availableLower || availableLower.includes(a)) && (!availableUpper || availableUpper.includes(b)));
}

export function intervalPair(hand, lower, upper, mode, a, b) {
  return intervalIndex.get([hand,upper-lower,pitchClass(lower)].join(':'))?.indexed[mode]?.get(a*10+b);
}
