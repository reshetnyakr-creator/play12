import {assessPose} from './model.mjs';
import {makeHandState,reachability} from './dfr.mjs';
import {positionFit,uniqueMapping} from './position.mjs';

const same=(a,b)=>a.key===b.key&&a.finger===b.finger;
const simple=(x)=>x.map(({id,key,finger})=>({id,key,finger}));

export function earlyReach(state,active,note,fingers,profile) {
  const hand=makeHandState({hand:note.hand,at:note.start,shape:state.shape,active,profile,last:state.last});
  return fingers.map(finger=>reachability(hand,finger,note.key,{target:note.id,lock:note.lock}));
}

export function moveEffects(state,held,picked,motion,early,profile) {
  const real=[...held,...picked];
  const movements=[{...motion,effect:motion.selected?.variant??motion.selected?.TR??'RETAIN'}];
  if(!picked.length||!state.last) return movements;
  for(const transition of motion.transitions) {
    // FE–14/16 (policyComparison and eligible) must already have passed.
    if(transition===motion.selected||transition.eligible===false||!['PASS','UNKNOWN'].includes(transition.applicability))continue;
    if(!['TR01','TR02','TR03','TR05'].includes(transition.TR))continue;
    const nominated=transition.dfr?.targetShape??motion.shape;
    if(!real.every(n=>nominated.some(x=>same(x,n))))continue;
    movements.push({...motion,shape:nominated,selected:transition,unknown:Number(transition.applicability==='UNKNOWN'),
      effect:transition.variant??transition.TR});
  }
  if(!early?.some(entry=>entry.zone==='OUT_OF_RANGE'||entry.action==='ADAPTATION'))return movements;
  const voluntary=state.shape.filter(n=>!held.some(h=>same(h,n))&&!picked.some(h=>same(h,n)));
  if(voluntary.length){
    const remaining=state.shape.filter(n=>!voluntary.includes(n)).concat(picked);
    const shape=uniqueMapping([...real,...remaining]);
    const fit=positionFit(picked[0].hand,shape,profile);
    if(fit.status!=='REQUIRES_CHANGE'){
      const evidence=profile?.assessAdaptation?.({hand:picked[0].hand,from:state.shape,to:shape,held,picked});
      if(evidence!=='FAIL'&&evidence!=='FORBIDDEN'){
        // Releasing an orientation assumption is not evidence about comfort.
        movements.push({...motion,shape,fit,unknown:evidence==='PASS'?0:1,effect:'RELEASE_LANDMARKS',
          landmarkEvidence:evidence==='PASS'?'PASS':'UNKNOWN',
          discardedLandmarks:simple(voluntary),beforeShape:simple(state.shape)});
      }
    }
  }
  return movements;
}

export function prepareAction(state,motion,picked,target,profile,secondsBetween) {
  if(!target||!picked.length) return null;
  const start=picked[0].start;
  if(start.cmp(target.start)>=0)return null;
  const contact=state.active.find(n=>n.finger===target.finger&&n.end.cmp(start)>0);
  const at=contact?.end??start;
  const description={event:target.id,key:target.key,finger:target.finger,deadline:String(target.start),
    from:picked[0].id,action:'PREPARE_ATTACK'};
  if(at.cmp(target.start)>0) return {...description,status:'FAIL',reason:'FINGER_HELD_PAST_DEADLINE'};
  const active=state.active.filter(n=>n.end.cmp(at)>0);
  const entries=earlyReach({...state,shape:motion.shape},active,{...target,start:at},[target.finger],profile);
  const evidence=profile?.assessPreparation?.({target,at,from:picked,shape:motion.shape,active,
    deadline:target.start,seconds:secondsBetween?.(at,target.start),readiness:entries[0]});
  if(evidence?.status==='PASS'&&evidence?.timing===true&&evidence.geometry===true&&
      Number.isFinite(secondsBetween?.(at,target.start))&&entries[0].source!=='MUSICAL_OBLIGATION')
    return {...description,status:'PASS',at:String(at),source:'HAND_PROFILE_PREPARATION',motion:evidence.action??'PREPARE'};
  if(evidence?.status==='FAIL')return {...description,status:'FAIL',reason:'PROFILE_REJECTED_PREPARATION'};
  return {...description,status:'UNKNOWN',at:String(at),reason:'PREPARATION_OR_TIME_UNMEASURED'};
}

// FE–17. The caller owns exhaustive absence of non-substitution moves in
// the inspected frontier; OPEN never counts as evidence of exclusivity.
export function contactTransfers(state,held,layer,options,alternatives) {
  const at=layer[0].start;
  const outcomes=[];
  for(const old of held)for(const finger of [1,2,3,4,5]){
    if(held.some(n=>n.finger===finger)||old.start.cmp(at)>=0)continue;
    const after=held.map(n=>n===old?{...n,finger,attackFinger:n.attackFinger??n.finger}:n);
    const movement=options.handProfile?.assessSubstitution?.({hand:old.hand,contact:old,finger,held,after,at,
      seconds:options.secondsBetween?.(old.start,at),targets:layer});
    const physical=assessPose(old.hand,after,options.handProfile);
    const failed=physical.reason||movement?.continuity===false||movement?.geometry===false||movement?.timing===false;
    const checked=movement?.geometry===true&&movement?.timing===true&&movement?.continuity===true&&
      movement?.necessaryShift===true&&Number.isFinite(options.secondsBetween?.(old.start,at))&&!physical.unknown;
    const status=failed||alternatives==='EXISTS'?'FAIL':checked&&alternatives==='EXHAUSTED'?'PASS':'UNKNOWN';
    const event={TR:'TR06',contact:old.id,key:old.key,from:old.finger,to:finger,atQ:String(at),
      releaseQ:String(old.end),status,attack:false,alternatives,
      reason:failed?'PHYSICAL_REJECTION':alternatives==='EXISTS'?'OTHER_ROUTE_AVAILABLE':
        status==='PASS'?'FE17_LAST_RESORT':'OPEN_PHYSICAL_OR_ALTERNATIVE_CHECK'};
    outcomes.push({event,after,shape:uniqueMapping([...after,...state.shape.filter(n=>n.key!==old.key&&n.finger!==finger)])});
  }
  return outcomes;
}
