import chord from '../fingering-v2/data/chord.json' with {type: 'json'};
import {arpeggios, lookupChord} from '../fingering-v2/libraries.mjs';

const pitches = {C:0,D:2,E:4,F:5,G:7,A:9,B:11};
const pitch = text => {
  const [, step, sign, octave] = text.match(/^([A-G])([♯♭#b]?)(-?\d+)$/);
  return 12 * (Number(octave) + 1) + pitches[step] + (sign ? ('♯#'.includes(sign) ? 1 : -1) : 0);
};
export const chordKey = (hand, keys) => [hand, (keys[0] % 12 + 12) % 12, ...keys.map(key => key - keys[0])].join(':');

export function libraryReferences() {
  const chords = {};
  for (const sheet of chord.sheets) for (const row of sheet.rows) {
    const keys = row[4].split(/\s+–\s+/).map(pitch);
    const key = chordKey(sheet.hand, keys);
    if (!chords[key]) chords[key] = lookupChord(sheet.hand, keys).map(({rank, provenance}, variantIndex) =>
      ({rank, provenance, variantIndex}));
  }
  return {chords, arps: arpeggios.map(row => ({
    hand: row.hand, classes: row.classes, steps: row.steps, provenance: row.provenance,
    options: [
      ...['up','down','cycle'].filter(field => row[field]).map(field => ({field, length: row[field].length})),
      ...row.alternatives.map((variant, variantIndex) => ({
        variantIndex, provenance: variant.provenance,
        fields: ['start','cycle','down'].filter(field => variant[field])
      }))
    ]
  }))};
}
