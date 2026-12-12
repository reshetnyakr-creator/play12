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


// Only measured support for the nearest different attack influences ranking.
// Unknown geometry and unsupported mappings are reported separately.
export function nextFingerPotential(hand,position,target,profile) {
  if (!target || position.shape.length===0) return null;
  const held=position.active.filter(note=>note.end.cmp(target.start)>0);
  const result={attackId:target.id,comfortable:[],practical:[],unknown:[]};
  for (const finger of target.lock==null?[1,2,3,4,5]:[target.lock]) {
    if (held.some(note=>note.finger===finger||note.key===target.key)) continue;
    if (position.shape.some(note=>(note.finger===finger)!==(note.key===target.key))) continue;
    let status='comfortable';
    for (const anchor of position.shape) {
      if (anchor.key===target.key) continue;
      const [low,high]=ordered(anchor,{key:target.key,finger});
      if ((high.finger-low.finger)*(hand==='L'?-1:1)<=0) {status=null;break;}
      const evidence=profile?.assessPair?.({hand,low,high});
      if (evidence==='FORBIDDEN') {status=null;break;}
      if (evidence==='PRACTICAL' && status==='comfortable') status='practical';
      else if (!['PASS','NATURAL','COMFORTABLE','PRACTICAL'].includes(evidence)) status='unknown';
    }
    if (status) result[status].push(finger);
  }
  return result;
}


// A single observation per dimension. Magnitude refines the positional
// observation, and uncertainty is not labelled a loss of physical comfort.
export function decisionEvidence(physical,quality,motion) {
  return {
    activeDiscomfort:physical.discomfort??0,
    activeUnknown:physical.unknown??0,
    positionalDiscomfort:quality?.positionalDiscomfort??0,
    comfortExtension:quality?.comfortExtension??0,
    positionalUnknown:quality?.positionalUnknown??0,
    octaveDeviation:quality?.octaveDeviation??0,
    sameFingerRelocation:quality?.sameFingerRelocation??0,
    transitionRequired:Number(motion.change||motion.transitions.length>0),
    transitionUnknown:motion.unknown,
    unconfirmedMovement:Number(Boolean(motion.unknown||quality?.positionalUnknown))
  };
}

export function describeMovement(at,physical,quality,motion) {
  const facts=decisionEvidence(physical,quality,motion);
  return [
    ['active-contacts','HAND_PROFILE','EXECUTION',
      {practicalPairs:facts.activeDiscomfort,unmeasured:facts.activeUnknown},facts.activeUnknown],
    ['retained-shape','HAND_PROFILE','EXECUTION',
      {practicalPairs:facts.positionalDiscomfort,extension:facts.comfortExtension,unmeasured:facts.positionalUnknown},
      facts.positionalUnknown],
    ['move','TRANSITION_MODEL','ENTRY',
      {required:Boolean(facts.transitionRequired),transition:motion.selected?.TR??null},facts.transitionUnknown],
    ['movement-policy','BEGINNER','ENTRY',
      {octaveDeviation:facts.octaveDeviation,sameFingerRelocation:facts.sameFingerRelocation},false]
  ].map(([scope,source,phase,value,unknown])=>({id:at+':'+scope,source,scope,phase,value,
    confidence:unknown?'UNKNOWN':'MODEL_ASSESSED'}));
}
