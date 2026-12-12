// Maps describe one nominated geometry at a time. Released placements are
// spatial hypotheses, while active contacts are musical obligations.
const fingers=[1,2,3,4,5];
export const keyboard=Array.from({length:88},(_,index)=>21+index);
const zones={NATURAL:'RELAXED',RELAXED:'RELAXED',COMFORTABLE:'COMFORTABLE',PASS:'COMFORTABLE',PRACTICAL:'PRACTICAL'};
const pair=(a,b)=>a.key<b.key?{low:a,high:b}:{low:b,high:a};
const contact=n=>({id:n.id,key:n.key,finger:n.finger,releaseQ:n.end==null?null:String(n.end)});
const confirmed=zone=>zone==='UNKNOWN'?'UNKNOWN':'CONFIRMED';

export function pairEvidence(profile,hand,anchors,target) {
  return anchors.map(anchor=>{
    const [low,high]=anchor.key<target.key?[anchor,target]:[target,anchor];
    const verdict=profile?.assessPair?.({hand,low,high});
    const fact={low:[low.key,low.finger],high:[high.key,high.finger],distance:high.key-low.key,
      pair:hand==='L'?String(high.finger)+low.finger:String(low.finger)+high.finger};
    return {...fact,zone:verdict==='NATURAL'?'RELAXED':verdict==='PASS'?'COMFORTABLE':verdict??'UNKNOWN',
      limits:profile?.measured?.[fact.pair]??null,source:'HAND_PROFILE_PAIR'};
  });
}

export function makeHandState({hand,at,shape=[],active=[],last,groupId,profile,configurationId,
  position}) {
  const held=active.filter(n=>n.end.cmp(at)>0);
  const spatial=[...shape];
  for (const n of held) if (!spatial.some(a=>a.key===n.key&&a.finger===n.finger)) spatial.push(n);
  const id=configurationId??JSON.stringify([hand,spatial.map(n=>[n.key,n.finger]).sort((a,b)=>a[0]-b[0])]);
  return {hand,at,atQ:String(at),configurationId:id,position:position??(spatial.length?'RETAINED_HYPOTHESIS':'UNKNOWN'),groupId:groupId??null,profile,shape:spatial,held,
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
  let L1={status:'UNKNOWN',confidence:'UNKNOWN',source:'HAND_PROFILE_PAIR',reason:'NO_SPATIAL_ANCHORS',facts:[]};
  let L2={status:'UNKNOWN',confidence:'UNKNOWN',source:'HAND_PROFILE_POSE',reason:'WHOLE_HAND_UNMEASURED'};
  const outcome=(zone,action,reason,extra={})=>({...base,zone,confirmation:confirmed(zone),action,
    requiresTransition:action==='TRANSITION',reason,L1,L2,...extra});
  if (conflicts.length) return outcome('OUT_OF_RANGE','BLOCKED','ACTIVE_CONTACT',{source:'MUSICAL_OBLIGATION'});
  if (lock!=null&&lock!==finger) return outcome('OUT_OF_RANGE','BLOCKED','MANUAL_ASSIGNMENT',{source:'MUSICAL_OBLIGATION'});
  if (state.position==='UNKNOWN'||!state.shape.length) return outcome('UNKNOWN','UNRESOLVED','POSITION_UNKNOWN');
  const profile=state.profile;
  const direction=state.hand==='L'?-1:1;
  const remapped=state.shape.some(n=>(n.key===key)!==(n.finger===finger)||
    (n.key-key)*(n.finger-finger)*direction<0);
  const action=remapped?'ADAPTATION':'DIRECT';
  const retained=state.shape.filter(n=>n.key!==key&&n.finger!==finger);
  const pose=[...retained,assigned];
  const argumentsForProfile={hand:state.hand,at,from:state.shape,contacts:pose,held,target:assigned};
  const facts=pairEvidence(profile,state.hand,retained,assigned);
  const effective=facts.filter(fact=>fact.zone!=='UNKNOWN');
  const forbidden=facts.findIndex(fact=>fact.zone==='FORBIDDEN');
  const evidence=facts.map(fact=>fact.zone);
  L1={status:forbidden>=0?'FAIL':effective.length===facts.length&&facts.length?'PASS':'UNKNOWN',
    confidence:forbidden>=0||effective.length===facts.length&&facts.length?'CONFIRMED':effective.length?'PARTIAL':'UNKNOWN',
    source:'HAND_PROFILE_PAIR',reason:forbidden>=0?'PAIR_LIMIT':!facts.length?'NO_SPATIAL_ANCHORS':
      effective.length<facts.length?'PAIR_UNMEASURED':null,facts};
  if (forbidden>=0) return outcome('OUT_OF_RANGE',action,'PAIR_LIMIT',{
    limitingContacts:[contact(retained[forbidden])],scope:'PROPOSED_GEOMETRY'});
  const whole=profile?.assessPose?.({hand:state.hand,contacts:pose,at,held});
  if (whole==='FORBIDDEN') {
    L2={status:'FAIL',confidence:'CONFIRMED',source:'HAND_PROFILE_POSE',reason:'WHOLE_HAND_LIMIT'};
    return outcome('OUT_OF_RANGE',action,'WHOLE_HAND_LIMIT');
  }
  if (zones[whole]) L2={status:'PASS',zone:zones[whole],confidence:'CONFIRMED',source:'HAND_PROFILE_POSE',reason:null};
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
  const joint=[];
  for(let i=0;i<all.length;i++) for(let j=i+1;j<all.length;j++) {
    const verdict=state.profile?.assessPair?.({hand:state.hand,...pair(all[i],all[j])});
    if (verdict==='FORBIDDEN') return {status:'FAIL',reason:'PAIR_LIMIT',entries};
    joint.push(zones[verdict]??'UNKNOWN');
  }
  const pose=state.profile?.assessPose?.({hand:state.hand,contacts:all,at,held:occupied});
  if (pose==='FORBIDDEN') return {status:'FAIL',reason:'WHOLE_HAND_LIMIT',entries};
  const evidence=[zones[pose]??'UNKNOWN',...joint,...entries.map(e=>e.zone)];
  if (evidence.includes('UNKNOWN')) return {status:'UNKNOWN',entries};
  return {status:'PASS',zone:evidence.includes('PRACTICAL')?'PRACTICAL':'COMFORTABLE',entries};
}

export function assessDfrTransition(profile,{candidate,from,to,held,time}) {
  const evidence=profile?.assessTrajectory?.({family:candidate.TR,variant:candidate.variant,from,to,held,time});
  const status=evidence?.status==='FAIL'||candidate.applicability==='FAIL'?'FAIL':
    evidence?.status==='PASS'&&candidate.applicability==='PASS'?'PASS':'UNKNOWN';
  return {status,source:evidence?.source??'HAND_PROFILE',intermediate:evidence?.intermediate??null,
    reason:evidence?.reason??(status==='UNKNOWN'?'TRAJECTORY_UNMEASURED':null),targetShape:evidence?.targetShape??null};
}

// In-position forecast. Only branches that have passed the joint posture
// check advance. Independent key maps are never combined into a route.
export function forecastDfr(initial,layers,{maxChecks=128,repeatConstraints=new Map()}={}) {
  let checks=0;
  let uncertain=false;
  const path=[];
  function visit(state,index,bindings) {
    if (index===layers.length) return path.slice();
    const layer=layers[index];
    const at=layer[0].start;
    let incomplete=false;
    function assign(notes,indexInLayer) {
      if (checks>=maxChecks) {incomplete=true;return null;}
      if (indexInLayer===layer.length) {
        checks++;
        const key=layer[0].repeatPhase;
        const signature=notes.map(n=>n.finger).join('');
        if (key&&bindings.has(key)&&bindings.get(key)!==signature) return null;
        const result=assessDfrLayer(state,notes,at);
        if(result.status==='UNKNOWN') uncertain=true;
        if(result.status!=='PASS'||result.zone==='PRACTICAL') return null;
        const keysUsed=new Set(notes.map(n=>n.key)), fingersUsed=new Set(notes.map(n=>n.finger));
        const shape=[...state.shape.filter(n=>!keysUsed.has(n.key)&&!fingersUsed.has(n.finger)),...notes];
        const next=makeHandState({...state,at,shape,active:[...state.held,...notes],configurationId:undefined});
        path.push({atQ:String(at),configurationId:next.configurationId,
          assignments:notes.map(n=>({id:n.id,finger:n.finger,key:n.key}))});
        const complete=visit(next,index+1,key?new Map([...bindings,[key,signature]]):bindings);
        path.pop();
        return complete;
      }
      const note=layer[indexInLayer];
      for(const finger of note.lock==null?fingers:[note.lock]){
        if(notes.some(n=>n.finger===finger)) continue;
        const found=assign([...notes,{...note,finger}],indexInLayer+1);
        if(found||incomplete) return found;
      }
      return null;
    }
    return assign([],0);
  }
  const route=visit(initial,0,repeatConstraints);
  return {status:route?'PASS':checks>=maxChecks?'INCOMPLETE':uncertain?'UNKNOWN':'NO_COMFORTABLE_IN_POSITION_ROUTE',
    checks,route,goals:layers.map(layer=>layer.map(n=>n.id))};
}
