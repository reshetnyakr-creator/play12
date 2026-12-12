// Maps describe one nominated geometry at a time. Released placements are
// spatial hypotheses, while active contacts are musical obligations.
const fingers=[1,2,3,4,5];
export const keyboard=Array.from({length:88},(_,index)=>21+index);
const zones={NATURAL:'RELAXED',RELAXED:'RELAXED',COMFORTABLE:'COMFORTABLE',PASS:'COMFORTABLE',PRACTICAL:'PRACTICAL'};
const pair=(a,b)=>a.key<b.key?{low:a,high:b}:{low:b,high:a};
const contact=n=>({id:n.id,key:n.key,finger:n.finger,releaseQ:String(n.end)});
const confirmed=zone=>zone==='UNKNOWN'?'UNKNOWN':'CONFIRMED';

export function makeHandState({hand,at,shape=[],active=[],last,groupId,profile,configurationId,
  position=shape.length?'RETAINED_HYPOTHESIS':'UNKNOWN'}) {
  const held=active.filter(n=>n.end.cmp(at)>0);
  const spatial=[...shape];
  for (const n of held) if (!spatial.some(a=>a.key===n.key&&a.finger===n.finger)) spatial.push(n);
  const id=configurationId??JSON.stringify([hand,spatial.map(n=>[n.key,n.finger]).sort((a,b)=>a[0]-b[0])]);
  return {hand,at,atQ:String(at),configurationId:id,position,groupId:groupId??null,profile,shape:spatial,held,
    physicalContacts:held.map(contact),fingers:fingers.map(finger=>{
      const current=held.find(n=>n.finger===finger);
      return {finger,status:current?'ACTIVE':'FREE',contactId:current?.id??null,
        heldKey:current?.key??null,releaseQ:current?String(current.end):null};
    }),last:last?{id:last.id,key:last.key,finger:last.finger}:null};
}

export function reachability(state,finger,key,{at=state.at,lock,required=[],target}={}) {
  const held=state.held.filter(n=>n.end.cmp(at)>0);
  const assigned={id:target??'dfr-target',key,finger};
  const obligations=[...held,...required];
  const conflicts=obligations.filter(n=>n.finger===finger||n.key===key);
  const base={finger,key,configurationId:state.configurationId,atQ:String(at),source:'HAND_PROFILE',
    limitingContacts:conflicts.map(contact)};
  const outcome=(zone,action,reason,extra={})=>({...base,zone,confirmation:confirmed(zone),action,
    requiresTransition:action==='TRANSITION',reason,...extra});
  if (conflicts.length) return outcome('OUT_OF_RANGE','BLOCKED','ACTIVE_CONTACT',{source:'MUSICAL_OBLIGATION'});
  if (lock!=null&&lock!==finger) return outcome('OUT_OF_RANGE','BLOCKED','MANUAL_ASSIGNMENT',{source:'MUSICAL_OBLIGATION'});
  if (state.position==='UNKNOWN'||!state.shape.length) return outcome('UNKNOWN','UNRESOLVED','POSITION_UNKNOWN');
  const profile=state.profile;
  const remapped=state.shape.some(n=>(n.key===key)!==(n.finger===finger));
  const action=remapped?'ADAPTATION':'DIRECT';
  const retained=state.shape.filter(n=>n.key!==key&&n.finger!==finger);
  const pose=[...retained,assigned];
  const argumentsForProfile={hand:state.hand,at,from:state.shape,contacts:pose,held,target:assigned};
  const evidence=[];
  for (const anchor of retained) {
    const pairs=pair(anchor,assigned);
    const verdict=profile?.assessPair?.({hand:state.hand,...pairs});
    if (verdict==='FORBIDDEN') return outcome('OUT_OF_RANGE',action,'PAIR_LIMIT',{
      limitingContacts:[contact(anchor)],scope:'PROPOSED_GEOMETRY'});
    evidence.push(zones[verdict]??'UNKNOWN');
  }
  const whole=profile?.assessPose?.({hand:state.hand,contacts:pose,at,held});
  if (whole==='FORBIDDEN') return outcome('OUT_OF_RANGE',action,'WHOLE_HAND_LIMIT');
  if (remapped) {
    const adaptation=profile?.assessAdaptation?.(argumentsForProfile);
    if (adaptation==='REQUIRES_TRANSITION') return outcome('OUT_OF_RANGE','TRANSITION','OUTSIDE_CURRENT_GROUP');
    if (adaptation!=='PASS') return outcome('UNKNOWN',action,'ADAPTATION_UNMEASURED',{pairZones:evidence});
  }
  const deviation=evidence.includes('PRACTICAL')?deviationDirection(state,assigned,retained):null;
  if (evidence.includes('UNKNOWN')||!zones[whole]||!evidence.length)
    return outcome('UNKNOWN',action,'WHOLE_HAND_OR_GEOMETRY_UNMEASURED',{pairZones:evidence,deviation});
  const zone=zones[whole]==='PRACTICAL'||evidence.includes('PRACTICAL')?'PRACTICAL':
    zones[whole]==='RELAXED'&&evidence.every(z=>z==='RELAXED')?'RELAXED':'COMFORTABLE';
  return outcome(zone,action,null,{pairZones:evidence,deviation});
}

function deviationDirection(state,target,anchors) {
  const directions=new Set();
  for (const anchor of anchors) {
    const {low,high}=pair(anchor,target);
    const id=state.hand==='L'?String(high.finger)+low.finger:String(low.finger)+high.finger;
    const bounds=state.profile?.measured?.[id];
    if (!bounds) continue;
    const distance=high.key-low.key;
    if (distance<bounds[1]) directions.add('COMPRESSION');
    if (distance>bounds[4]) directions.add('EXTENSION');
  }
  return directions.size?[...directions]:null;
}

export function reachabilityMap(state,goals=keyboard.map(key=>({key}))) {
  return fingers.map(finger=>({finger,entries:goals.map(goal=>reachability(state,finger,goal.key,
    {at:goal.start,lock:goal.lock,target:goal.id}))}));
}

// These placements are checked jointly. A singleton map cannot prove that
// two attacks can share one calibrated pose or one finger.
export function assessDfrLayer(state,notes,at=state.at) {
  const occupied=state.held.filter(n=>n.end.cmp(at)>0);
  const all=[...occupied,...notes];
  if (new Set(all.map(n=>n.finger)).size!==all.length||new Set(all.map(n=>n.key)).size!==all.length)
    return {status:'FAIL',reason:'ACTIVE_CONTACT_CONFLICT',entries:[]};
  const entries=notes.map(n=>reachability(state,n.finger,n.key,{at,lock:n.lock,target:n.id}));
  if (entries.some(e=>e.zone==='OUT_OF_RANGE')) return {status:'FAIL',reason:'OUTSIDE_CONFIGURATION',entries};
  for(let i=0;i<all.length;i++) for(let j=i+1;j<all.length;j++) {
    if (state.profile?.assessPair?.({hand:state.hand,...pair(all[i],all[j])})==='FORBIDDEN')
      return {status:'FAIL',reason:'PAIR_LIMIT',entries};
  }
  const pose=state.profile?.assessPose?.({hand:state.hand,contacts:all,at,held:occupied});
  if (pose==='FORBIDDEN') return {status:'FAIL',reason:'WHOLE_HAND_LIMIT',entries};
  return {status:!zones[pose]||entries.some(e=>e.zone==='UNKNOWN')?'UNKNOWN':'PASS',entries};
}

export function assessDfrTransition(profile,{candidate,from,to,held,time}) {
  const evidence=profile?.assessTrajectory?.({family:candidate.TR,variant:candidate.variant,from,to,held,time});
  const status=evidence?.status==='FAIL'||candidate.applicability==='FAIL'?'FAIL':
    evidence?.status==='PASS'&&candidate.applicability==='PASS'?'PASS':'UNKNOWN';
  return {status,source:evidence?.source??'HAND_PROFILE',intermediate:evidence?.intermediate??null,
    reason:evidence?.reason??(status==='UNKNOWN'?'TRAJECTORY_UNMEASURED':null)};
}
