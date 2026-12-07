import {arpeggios, pitchClass, lookupChord} from './libraries.mjs';

const mod = value => (value % 3 + 3) % 3;
const arpIndex = new Map();
for (const row of arpeggios) for (let phase=0;phase<3;phase++) for (const direction of [1,-1]) {
  const step = i => direction * row.steps[mod(phase + direction*i - (direction<0 ? 1 : 0))];
  const key = [row.hand,row.classes[phase],step(0),step(1)].join(':');
  if (!arpIndex.has(key)) arpIndex.set(key,[]);
  arpIndex.get(key).push({row,phase,direction,step});
}

export function recognizeArpeggio(notes) {
  if (notes.length<3 || notes.some((note,i)=>note.hand!==notes[0].hand ||
    note.voice!==notes[0].voice || note.part!==notes[0].part || note.voice==null ||
    (i && (notes[i-1].end.cmp(note.start)!==0 || notes[i-1].start.cmp(note.start)>=0)))) return [];
  const key = [notes[0].hand,pitchClass(notes[0].key),notes[1].key-notes[0].key,notes[2].key-notes[1].key].join(':');
  return (arpIndex.get(key)??[]).filter(({step})=>notes.slice(1).every((n,i)=>n.key-notes[i].key===step(i)));
}

function templates(notes, {row,phase,direction}) {
  const size = notes.length;
  const variants = [];
  const add = (fingers, rank, provenance, offset=0) => {
    if (fingers?.length >= 3) variants.push({fingers,rank,provenance,offset});
  };
  const full = direction===1 ? row.up : row.down;
  if (phase===0 && size<=7) add(full.slice(0,size),0,row.provenance);
  // Only the interior of a two-octave template has neither a start nor an end fingering.
  if (size<=5) for (let offset=1;offset+size<=6;offset++) {
    if (mod(offset*direction)===phase) add(full.slice(offset,offset+size),1,row.provenance);
  }
  if (direction===1) add(Array.from({length:size},(_,i)=>row.cycle[(phase+i)%3]),1,row.provenance);
  else {
    const interior = full.slice(1,6);
    if (interior[0]===interior[3] && interior[1]===interior[4])
      add(Array.from({length:size},(_,i)=>interior[mod(-phase+i-1)]),1,row.provenance);
  }
  for (const a of row.alternatives) {
    if (phase===0) add((direction===1?a.start:a.down)?.slice(0,size),2,a.provenance);
    if (direction===1 && a.cycle) add(Array.from({length:Math.min(size,3)},(_,i)=>a.cycle[(phase+i)%3]),2,a.provenance);
  }
  return variants;
}

export function layersFor(contacts) {
  const times = new Map();
  for (const contact of contacts) {
    const key = String(contact.start);
    if (!times.has(key)) times.set(key,[]);
    times.get(key).push(contact);
  }
  return [...times.values()].sort((a,b)=>a[0].start.cmp(b[0].start))
    .map(notes=>notes.sort((a,b)=>a.key-b.key || a.id.localeCompare(b.id)));
}

export function structuresFor(layers) {
  const chords = new Map(), arps = new Map(), suggestions = new Map(), chains = new Map();
  for (const notes of layers) {
    if (notes.length>1) chords.set(notes[0].id,lookupChord(notes[0].hand,notes.map(n=>n.key)));
    const streams = new Map();
    for (const n of notes) {
      if (n.voice==null) continue;
      const key = JSON.stringify([n.part,n.voice]);
      if (!streams.has(key)) streams.set(key,[]);
      streams.get(key).push(n);
    }
    for (const [key, simultaneous] of streams) {
      if (!chains.has(key)) chains.set(key,[]);
      chains.get(key).push(simultaneous.length===1 ? simultaneous[0] : null);
    }
  }
  for (const chain of chains.values()) for (let start=0;start+2<chain.length;start++) {
    if (chain.slice(start,start+3).some(n=>!n)) continue;
    const triple = chain.slice(start,start+3);
    const matches = recognizeArpeggio(triple);
    if (!matches.length) continue;
    for (const match of matches) {
      const notes = [...triple];
      while (chain[start+notes.length] && notes.at(-1).end.cmp(chain[start+notes.length].start)===0 &&
        chain[start+notes.length].key-notes.at(-1).key===match.step(notes.length-1)) {
        notes.push(chain[start+notes.length]);
      }
      // Count only maximal monotone runs in each stream, while exposing phase candidates.
      const prev = chain[start-1];
      if (prev && prev.end.cmp(notes[0].start)===0 && notes[0].key-prev.key===match.step(-1)) continue;
      const id = 'arp:'+notes[0].id+':'+notes.at(-1).id+':'+match.direction;
      const candidates = templates(notes,match).map((candidate,index)=>({...candidate,variant:id+':'+match.row.id+'#'+index}));
      const segment = arps.get(id);
      if (segment) segment.candidates.push(...candidates);
      else arps.set(id,{id, ids:notes.map(n=>n.id), length:notes.length,
        direction:match.direction, confidence:notes.length===3?'CANDIDATE':'CYCLE_MATCH', candidates});
      for (const c of candidates) c.fingers.forEach((finger,index)=>{
        const note = notes[index+c.offset];
        if (!note) return;
        if (!suggestions.has(note.id)) suggestions.set(note.id,[]);
        suggestions.get(note.id).push({id,finger,rank:c.rank,provenance:c.provenance,variant:c.variant,
          first:index===0,last:index===c.fingers.length-1});
      });
    }
  }
  const passages = [...arps.values()];
  const byId = new Map(layers.flat().map(n=>[n.id,n]));
  for (const passage of passages) {
    const registers = new Map();
    passage.continuous = passage.ids.some(id=>{
      const key = byId.get(id).key;
      const pc = pitchClass(key);
      if (registers.has(pc) && registers.get(pc)!==key) return true;
      registers.set(pc,key);
      return false;
    });
  }
  const continuousIds = new Set(passages.filter(a=>a.continuous).flatMap(a=>a.ids));
  const broken = [];
  for (const chain of chains.values()) for (let start=0;start+2<chain.length;) {
    const first = chain[start];
    if (!first || continuousIds.has(first.id)) {start++;continue;}
    const keys = new Set();
    let end = start;
    let best;
    while (end<chain.length) {
      const note = chain[end];
      if (!note || continuousIds.has(note.id) ||
          (end>start && chain[end-1].end.cmp(note.start)!==0)) break;
      keys.add(note.key);
      if (keys.size>4) break;
      if (keys.size>=3) {
        const shape = [...keys].sort((a,b)=>a-b);
        const templates = lookupChord(first.hand,shape);
        if (best && keys.size>best.shape.length && end-start+1>best.shape.length+1) break;
        if (templates.length) best={end,shape,templates};
        else if (best) break;
      }
      end++;
    }
    if (!best) {start++;continue;}
    const notes = chain.slice(start,best.end+1);
    const ids = notes.map(n=>n.id);
    const id = 'broken:'+ids[0]+':'+ids.at(-1);
    broken.push({id,ids,length:ids.length,keys:best.shape,kind:'broken-chord',candidates:
      best.templates.map((c,i)=>({...c,offset:0,variant:id+':'+c.provenance.rowId+'#'+i,
        fingers:notes.map(n=>c.fingers[best.shape.indexOf(n.key)])}))});
    start=best.end+1;
  }
  return {chords,arps:passages,broken,suggestions};
}

// Non-overlapping windows are selected deterministically after discovering
// equivalent occurrences. A shared solution is preferred, with a fallback.
export function patternsFor(layers) {
  const occurrences = new Map(), chosen = new Map();
  for (let at=0;at+3<=layers.length;at++) {
    const t = layers[at][0].start;
    const key = JSON.stringify(layers.slice(at,at+3).map(layer=>layer.map(n=>[
      n.key, String(n.start.sub(t)),String(n.end.sub(n.start)),n.part,n.voice
    ])));
    if (!occurrences.has(key)) occurrences.set(key,[]);
    occurrences.get(key).push(at);
  }
  const occupied = new Set();
  for (const [key, offsets] of occurrences) {
    const clean = [];
    for (const offset of offsets) {
      if (clean.length && offset<clean.at(-1)+3 || [0,1,2].some(i=>occupied.has(offset+i))) continue;
      clean.push(offset);
    }
    if (clean.length<2) continue;
    clean.forEach((offset,occurrence)=>[0,1,2].forEach(phase=>{
      occupied.add(offset+phase);
      const first = layers[offset][0], last = layers[offset+2][0];
      const boundary = (layer,at) => layer?.map(n=>[n.key,String(n.start.sub(at)),String(n.end.sub(at))]);
      chosen.set(offset+phase,{key,phase,occurrence,count:clean.length,
        entry:boundary(layers[offset-1],first.start),exit:boundary(layers[offset+3],last.start)});
    }));
  }
  return chosen;
}
