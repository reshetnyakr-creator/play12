import {assessPose,white} from '../fingering-v2/model.mjs';
import {makeHandState,reachabilityMap,assessDfrTransition} from '../fingering-v2/dfr.mjs';
import {positionFit,uniqueMapping} from '../fingering-v2/position.mjs';
import {contextualBeginnerTransitions} from '../fingering-v21/engine.mjs';
import {prepareAction} from '../fingering-v2/fpa-movement.mjs';
import {movementEvidence} from '../fingering-v2/movement-evidence.mjs';

const possible=t=>t.eligible!==false&&['PASS','UNKNOWN'].includes(t.applicability);

export function fingerState(state,held,targets,at,hand,options) {
  const model=makeHandState({hand,at,shape:state.shape,active:held,profile:options.handProfile,groupId:state.position?.id,last:state.last});
  const maps=options.ablations?.dfr===false?[]:reachabilityMap(model,targets);
  return {fingers:model.fingers,configurationId:model.configurationId,maps};
}

export function reachRows(frame,goal) {
  return frame.maps.flatMap(row=>row.entries.filter(entry=>entry.key===goal.key));
}

export function connect(state,held,picked,layer,position,library,options) {
  const hand=layer[0].hand,at=layer[0].start;
  const active=[...held,...picked];
  const physical=assessPose(hand,active,options.handProfile);
  if(physical.reason || options.handProfile?.assessPose?.({hand,contacts:active,at,held})==='FORBIDDEN')
    return {reason:physical.reason??'HAND_LIMIT',physical};
  const previous=state.last,current=picked[0];
  const boundary=Boolean(state.position&&state.position.id!==position.id);
  const presented=uniqueMapping([...(boundary?held:state.shape),...picked]);
  const originalFit=positionFit(hand,presented,options.handProfile);
  const inherited=previous&&picked.length===1&&previous.key===current.key&&previous.finger===current.finger&&
    presented.length===state.shape.length&&originalFit.reason==='ORDER_CHANGE';
  const release=originalFit.status==='REQUIRES_CHANGE'&&!inherited;
  const shape=release?uniqueMapping(active):presented;
  let transitions=[], alternatives=[null];
  const endpoints=new Map();
  if(previous&&current&&options.ablations?.connections!==false) {
    const crossing=(current.key-previous.key)*(current.finger-previous.finger)*(hand==='L'?-1:1)<0;
    const repeated=previous.key===current.key&&previous.finger!==current.finger;
    if(boundary||release||crossing||repeated) {
      const origin=held.some(c=>c.id===previous.id)?previous.start:previous.end;
      const time={quarters:String(at.sub(origin)),seconds:options.secondsBetween?.(origin,at)};
      transitions=contextualBeginnerTransitions({contact:previous,reach:state.reach},
        {contact:current,reach:options.handProfile?.reach?.({hand,shape}),change:boundary||release},
        held,time,{assessTransition:options.handProfile?.assessTransition,library,dfr:true});
      for(const candidate of transitions.filter(possible)) {
        const compatiblePose=positionFit(hand,uniqueMapping([...state.shape,...active]),options.handProfile);
        // A free transfer discards released landmarks. Adaptations can carry
        // the prior shape only when its assignments are still compatible.
        const target=candidate.TR!=='TR01'&&compatiblePose.status!=='REQUIRES_CHANGE'?
          uniqueMapping([...state.shape,...active]):uniqueMapping(active);
        candidate.dfr=assessDfrTransition(options.handProfile,{candidate,from:state.shape,to:target,held,time});
        const assessed=candidate.dfr.targetShape;
        if(assessed&&(!active.every(n=>assessed.some(a=>a.key===n.key&&a.finger===n.finger))||
            assessPose(hand,assessed,options.handProfile).reason)) {
          candidate.dfr={...candidate.dfr,status:'FAIL',reason:'TRAJECTORY_TARGET_CONTACT_CONFLICT'};
        }
        endpoints.set(candidate,candidate.dfr.status==='PASS'&&assessed?assessed:target);
        if(candidate.dfr.status==='FAIL') {
          candidate.applicability='FAIL';
          candidate.reasons=[...candidate.reasons,candidate.dfr.reason??'TRAJECTORY_REJECTED'];
        }
      }
      // A remap of released landmarks can require a shape change without
      // scheduling a free transfer of the base position.
      const transferOutsideMap=!boundary&&transitions.some(t=>t.TR==='TR01'&&possible(t));
      if(transferOutsideMap)for(const t of transitions.filter(t=>t.TR==='TR01')) {
        t.positionCompatibility='INCOMPATIBLE';
        t.positionReason='PM_TRANSFER_REQUIRED';
      }
      const simple=transitions.filter(t=>['TR01','TR02'].includes(t.TR)&&t.positionCompatibility!=='INCOMPATIBLE'&&possible(t));
      for(const candidate of transitions.filter(t=>t.policyComparison==='REQUIRED')) {
        if(simple.some(t=>t.applicability==='PASS')) {
          candidate.eligible=false;
          candidate.policyResolution='SIMPLER_TRANSFER_AVAILABLE';
        } else {
          // A local candidate list cannot close a competing complete route.
          candidate.policyResolution='ALTERNATIVES_UNRESOLVED';
          if(candidate.applicability==='PASS')candidate.applicability='UNKNOWN';
        }
      }
      alternatives=transitions.filter(t=>possible(t)&&t.positionCompatibility!=='INCOMPATIBLE');
      if(!alternatives.length&&transferOutsideMap)
        return {reason:'PM_TRANSFER_REQUIRED',transitions,physical};
      if(!alternatives.length) {
        const unknown=transitions.some(t=>t.applicability==='UNKNOWN');
        const unmodelled=transitions.every(t=>t.reasons.includes('STRUCTURAL_CRITERIA'));
        if(!unmodelled||options.mode==='strict')
          return {reason:unknown?'TRANSITION_UNRESOLVED':'TRANSITION_REJECTED',transitions,physical,unknown};
        alternatives=[{TR:null,applicability:'UNKNOWN',reasons:['TRANSITION_UNMODELLED']}];
      }
    }
  }
  const motions=alternatives.map(selected=>{
    const endpoint=endpoints.get(selected)??shape;
    const fit=positionFit(hand,endpoint,options.handProfile);
    return {shape:endpoint,reach:options.handProfile?.reach?.({hand,shape:endpoint}),fit,selected,
      effect:selected?.TR??(release?'RELEASE_LANDMARKS':boundary?'POSITION_BOUNDARY':'RETAIN_OR_ADAPT'),
      unknown:Boolean(selected?.applicability==='UNKNOWN'||physical.unknown||position.status==='UNKNOWN'||fit.status!=='COMPATIBLE'),
      change:boundary,transitions,
      quality:movementEvidence(hand,state,picked,held,endpoint,options.handProfile)};
  });
  if(options.mode==='strict'&&motions.every(m=>m.unknown))return {reason:'UNKNOWN_GEOMETRY',transitions,physical,unknown:true};
  return {active,motions:options.mode==='strict'?motions.filter(m=>!m.unknown):motions,physical,
    quality:movementEvidence(hand,state,picked,held,shape,options.handProfile)};
}

export function prepare(state,motion,picked,next,options) {
  if(options.ablations?.dfr===false||!options.handProfile?.assessPreparation)return [];
  return next.flatMap(goal=>(goal.lock?[goal.lock]:[1,2,3,4,5])
    .map(finger=>prepareAction(state,motion,picked,{...goal,finger},options.handProfile,options.secondsBetween))
    .filter(Boolean));
}

export const centerUse=(position,picked)=>picked.filter(n=>white(n.key)&&position.hand==='R'&&
  n.finger>=2&&n.finger<=4).reduce((sum,n)=>sum+(position.heat[n.key]??0),0);
