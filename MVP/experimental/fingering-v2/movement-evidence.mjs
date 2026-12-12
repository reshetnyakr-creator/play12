const ordered = (a,b)=>a.key<b.key?[a,b]:[b,a];

function octavePreference(hand,a,b) {
  if (Math.abs(a.key-b.key)!==12) return null;
  const [low,high]=ordered(a,b);
  return hand==='L'?low.finger===5&&high.finger===1:low.finger===1&&high.finger===5;
}

export function automaticOctaveViolation(hand,active) {
  for (const [i,a] of active.entries()) for (const b of active.slice(i+1)) {
    if (a.lock===a.finger && b.lock===b.finger) continue;
    if (octavePreference(hand,a,b)===false) return [a.id,b.id];
  }
  return null;
}

// Positional evidence concerns newly introduced pairs in the actually retained
// shape. It is separate from a hard contact check and from preparation cost.
export function movementEvidence(hand,previous,picked,held,shape,profile) {
  let positionalDiscomfort=0, positionalUnknown=0, comfortExtension=0;
  const isNew=note=>picked.some(n=>n.id===note.id)&&
    !previous.shape.some(n=>n.key===note.key&&n.finger===note.finger);
  for (const [i,a] of shape.entries()) for (const b of shape.slice(i+1)) {
    if (!isNew(a)&&!isNew(b)) continue;
    if ([...held,...picked].some(n=>n.id===a.id) && [...held,...picked].some(n=>n.id===b.id)) continue;
    const [low,high]=ordered(a,b);
    const verdict=profile?.assessPair?.({hand,low,high});
    if (verdict==='PRACTICAL') positionalDiscomfort++;
    else if (!['NATURAL','COMFORTABLE','PASS'].includes(verdict)) positionalUnknown++;
    if (verdict==='PRACTICAL' && profile.measured) {
      const pair=[low.finger,high.finger].sort((x,y)=>x-y).join('');
      const bounds=profile.measured[pair];
      if (bounds) {
        const distance=high.key-low.key;
        comfortExtension+=Math.max(0,bounds[1]-distance,distance-bounds[4]);
      }
    }
  }
  const from=previous.last, to=picked[0];
  const sequential=from&&to&&!held.some(note=>note.id===from.id);
  const octave=sequential?octavePreference(hand,from,to):null;
  return {positionalDiscomfort,positionalUnknown,comfortExtension,
    octave,octaveDeviation:Number(octave===false),
    sameFingerRelocation:Number(Boolean(sequential&&from.key!==to.key&&from.finger===to.finger))};
}
