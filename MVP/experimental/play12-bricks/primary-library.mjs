import {lookupChord,arpeggios} from '../fingering-v2/libraries.mjs';
import {libraryReferences} from './library-references.mjs';
export function primaryLibrary() {
  const {chords}=libraryReferences();
  return {scales:null,
    chords:Object.fromEntries(Object.keys(chords).map(key=>{
      const [hand,root,...intervals]=key.split(':');
      return [key,lookupChord(hand,intervals.map(i=>Number(root)+Number(i)))];
    })),
    arps:arpeggios};
}
