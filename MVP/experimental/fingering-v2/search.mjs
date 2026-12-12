import {pickFpaRoute,routeEvidence} from './fpa-choice.mjs';
import {contactTransfers,earlyReach,moveEffects,prepareAction} from './fpa-movement.mjs';
import {compareFpa,decideFpa,preparationRequirements,ready,rejectionEvidence,transitionContract,verification} from './fpa.mjs';
import {compareDfrRoutes,compareDfrTransitions,forecastEvidence,planDfrEvidence,targetHypotheses} from './dfr-decision.mjs';
import {assessDfrLayer,assessDfrTransition,forecastDfr,makeHandState} from './dfr.mjs';
import {automaticOctaveViolation,decisionEvidence,describeMovement,movementEvidence,nextFingerPotential} from './movement-evidence.mjs';
import {contextualChoices} from './contextual-priority.mjs';
import {intervalPair} from './libraries.mjs';
import {assessPose, evaluateTransition} from './model.mjs';
import {layersFor, patternsFor, structuresFor} from './structures.mjs';

import {positionFit, preparation, uniqueMapping} from './position.mjs';
import {libraryPriority} from './priority.mjs';

const fingers = [1,2,3,4,5];
const preparationRank=10; // Current Beginner rank's next-attack preparation field.
const isPreference=status=>['CONFIRMED_PREFERENCE','PROVISIONAL_PREFERENCE'].includes(status);
const noRequirements = new Map();
const compareCost = (a,b) => {
  for (let i=0;i<a.length;i++) if (a[i]!==b[i]) return a[i]-b[i];
  return 0;
};

function* placements(layer, held, blocked, required=noRequirements, preserveLocks=false,order) {
  const available = fingers.filter(f=>!held.some(c=>c.finger===f));
  function* visit(index, used, picked) {
    if (index===layer.length) { yield picked; return; }
    const note = layer[index];
    const fixed = required.get(note.id);
    const occupied = held.some(c=>c.key===note.key) || picked.some(c=>c.key===note.key && c.finger!=null);
    if (fixed!==null && !blocked.has(note.id) && !occupied) for (const finger of order?order(note,available):available) {
      if ((fixed===undefined || finger===fixed) && !used.includes(finger) && (note.lock==null || note.lock===finger) &&
          !layer.slice(index+1).some(later=>later.lock===finger && !blocked.has(later.id))) {
        yield* visit(index+1,[...used,finger],[...picked,{...note,finger}]);
      }
    }
    if (fixed!=null || (preserveLocks && note.lock!=null && !blocked.has(note.id))) return;
    yield* visit(index+1,used,[...picked,{...note,finger:null,reason:blocked.get(note.id) ??
      (note.lock!=null?'LOCK_CONFLICT':occupied||available.every(f=>used.includes(f))?'ACTIVE_CONTACT_CONFLICT':null)}]);
  }
  yield* visit(0,[],[]);
}

export function positionAndTransition(state, picked, held, layer, hand, options) {
  const proposed = uniqueMapping([...state.shape,...picked]);
  const assessedFit = positionFit(hand,proposed,options.handProfile);
  const old = state.last;
  const repeatsMapping = options.positionContinuity && picked.length===1 && old &&
    old.id!==picked[0].id && old.key===picked[0].key && old.finger===picked[0].finger &&
    proposed.length===state.shape.length;
  // An inherited ordering issue is not evidence that this attack remaps the hand.
  const fit = repeatsMapping && assessedFit.reason==='ORDER_CHANGE'
    ? {...assessedFit,status:'UNKNOWN',reason:'INHERITED_ORDER_CHANGE',continuity:'SAME_KEY_SAME_FINGER'}
    : assessedFit;
  // A genuinely occupied pose was checked separately. Released keys only
  // describe the old shape and can never prohibit relocating it.
  const hasCalibration=options.dfr&&options.handProfile?.assessPose&&options.handProfile?.assessAdaptation;
  const adaptation=hasCalibration&&picked.length&&state.shape.length
    ? assessDfrLayer(makeHandState({hand,at:layer[0].start,shape:state.shape,active:held,profile:options.handProfile}),picked)
    : null;
  const change = picked.length>0 && fit.status==='REQUIRES_CHANGE' && state.shape.length>0 &&
    !(adaptation?.status==='PASS'&&adaptation.zone==='COMFORTABLE');
  const shape = change ? uniqueMapping([...held,...picked]) : proposed;
  const reach = options.handProfile?.reach?.({hand,shape});
  if ((!old||!picked.length)&&layer.some(note=>options.diagnosticTransitions?.has(note.id)))
    return {fit,shape,reach,change:false,reason:'DIAGNOSTIC_TRANSITION_NOT_APPLICABLE',transitions:[]};
  if (!old || !picked.length) return {fit,shape,reach,change:false,transitions:[],unknown:0};
  const next = picked[0];
  const crossing = (next.key-old.key)*(next.finger-old.finger)*(hand==='L'?-1:1)<0;
  if (!change && !crossing && !options.diagnosticTransitions?.has(next.id)) return {fit,shape,reach,change,transitions:[],unknown:0};
  const origin = held.some(c=>c.id===old.id) ? old.start : old.end;
  const time = {quarters:String(layer[0].start.sub(origin)),seconds:options.secondsBetween?.(origin,layer[0].start)};
  const transitions = (options.evaluateTransition??evaluateTransition)({contact:old,reach:state.reach},
    {contact:next,reach,change},held,time,{assessTransition:options.handProfile?.assessTransition,
      skills:options.skillProfile,library:options.library,dfr:options.dfr});
  if (options.dfr) for (const candidate of transitions) {
    if (!['TR01','TR02','TR03'].includes(candidate.TR)||candidate.applicability==='FAIL') continue;
    if (!candidate.variant&&candidate.TR==='TR03') candidate.variant=next.finger===1?'TR03-A':'TR03-B';
    candidate.dfr=assessDfrTransition(options.handProfile,{candidate,from:state.shape,to:shape,held,time});
    if (candidate.dfr.status==='FAIL') {
      candidate.applicability='FAIL';
      candidate.reasons=[...candidate.reasons,candidate.dfr.reason??'TRAJECTORY_REJECTED'];
    }
    if (candidate.dfr.status==='PASS'&&options.dfrGoals?.length) {
      const proposedTarget=candidate.dfr.targetShape??shape;
      // Every concurrent assignment survives in the nominated target pose.
      const compatible=[...held,...picked].every(n=>proposedTarget.some(c=>c.finger===n.finger&&c.key===n.key));
      const target=makeHandState({hand,at:layer[0].start,shape:proposedTarget,active:[...held,...picked],profile:options.handProfile});
      const measured=compatible&&positionFit(hand,target.shape,options.handProfile).status==='COMPATIBLE';
      candidate.dfr.targetConfigurationId=target.configurationId;
      candidate.dfr.continuation=measured?forecastDfr(target,options.dfrGoals,{repeatConstraints:state.patterns}):
        {status:'UNKNOWN',reason:'TARGET_POSTURE_UNMEASURED'};
      if(!compatible){
        candidate.applicability='FAIL';
        candidate.dfr.status='FAIL';
        candidate.dfr.reason='TARGET_CONTACT_CONFLICT';
      }
    }
  }
  if (options.functionalDfr && options.dfrGoals?.length) {
    const peers=transitions.filter(t=>['TR01','TR02','TR03'].includes(t.TR)&&t.applicability!=='FAIL');
    if (options.dfrReference||options.handProfile?.assessTrajectory||peers.some(t=>t.policyComparison==='REQUIRED')) for (const candidate of peers) {
      const hypotheses=targetHypotheses({family:candidate.TR,from:state.shape,active:[...held,...picked],
        hand,profile:options.handProfile,measured:candidate.dfr?.targetShape});
      candidate.dfr.targets=hypotheses.map(({id,kind,shape})=>({id,kind,shape:shape.map(({key,finger,id})=>({key,finger,id})), L4:forecastEvidence({
        hand,profile:options.handProfile,initial:{active:[...held,...picked],last:picked.at(-1),shape},
        goals:options.dfrGoals,bindings:state.patterns,maxChecks:options.dfrReference?150:30,summarize:!options.dfrReference
      })}));
      candidate.dfr.L3={status:candidate.dfr.status,confidence:candidate.dfr.status==='UNKNOWN'?'UNKNOWN':'CONFIRMED',source:candidate.dfr.source,reason:candidate.dfr.reason,
        time,intermediate:candidate.dfr.intermediate};
    }
  }
  if (options.dfr&&!options.dfrReference) for (const candidate of transitions) {
    if (candidate.policyComparison!=='REQUIRED') continue;
    const transfers=transitions.filter(t=>['TR01','TR02'].includes(t.TR)&&t.applicability!=='FAIL');
    candidate.eligible=candidate.dfr?.continuation?.status==='PASS'&&transfers.every(t=>
      t.dfr?.continuation?.status==='NO_COMFORTABLE_IN_POSITION_ROUTE');
    candidate.dfr.comparison=candidate.eligible?'CONFIRMED_CONTINUATION':'UNRESOLVED';
    if (options.functionalDfr && candidate.dfr.targets?.length) {
      const results=transfers.map(other=>({family:other.TR,
        status:compareDfrTransitions(candidate,other,options.skillProfile)}));
      // The comparison uses L4 under the same goals. Neither unconfirmed
      // timing by itself nor a speculative crossing pose proves superiority.
      const result=results.length&&results.every(row=>isPreference(row.status));
      candidate.eligible||=Boolean(result);
      if(result) candidate.dfr.comparison=results.every(row=>row.status==='CONFIRMED_PREFERENCE')?
        'CONFIRMED_PREFERENCE':'PROVISIONAL_PREFERENCE';
      candidate.dfr.comparisons=results;
    }
    if (!candidate.eligible) candidate.reasons=[...candidate.reasons,'DFR_COMPARISON_UNRESOLVED'];
  }
  const requiredTransition=options.diagnosticTransitions?.get(next.id);
  if(requiredTransition) {
    const candidate=transitions.find(t=>(t.variant??t.TR)===requiredTransition &&
      (t.applicability==='PASS'||t.applicability==='UNKNOWN'&&options.mode!=='strict'));
    return candidate?{fit,shape,reach,change,transitions,selected:{...candidate,diagnosticConstraint:true},
      unknown:Number(candidate.applicability==='UNKNOWN')}:
      {fit,shape,reach,change,transitions,reason:'DIAGNOSTIC_TRANSITION_NOT_APPLICABLE'};
  }
  const viable = transitions.filter(t=>t.eligible!==false &&
    (t.applicability==='PASS' || (t.applicability==='UNKNOWN' && options.mode!=='strict')));
  if (!viable.length) {
    const unknown = transitions.filter(t=>t.applicability==='UNKNOWN');
    const unmodelled = transitions.every(t=>t.reasons.includes('STRUCTURAL_CRITERIA'));
    return {fit,shape,reach,change,reason:unknown.length ? (unknown.some(t=>t.reasons.includes('UNKNOWN_TIME'))?'UNKNOWN_TIME':'UNKNOWN_GEOMETRY')
      : unmodelled?'TRANSITION_UNMODELLED':'NO_FEASIBLE_PATH',unresolved:Boolean(unknown.length)||unmodelled,transitions};
  }
  const pass = viable.some(t=>t.applicability==='PASS');
  const preferred = options.preferenceProfile?.preferredSkills??[];
  const eligible = viable.filter(t=>t.applicability===(pass?'PASS':'UNKNOWN'));
  // Keep ties as alternatives. A neutral ID only serializes a tied display choice.
  if (options.functionalDfr) for(const candidate of eligible) {
    if(candidate.policyComparison==='REQUIRED'||!candidate.dfr?.targets?.length) continue;
    const peers=eligible.filter(other=>other!==candidate);
    const comparisons=peers.map(other=>({family:other.TR,
      status:compareDfrTransitions(candidate,other,options.skillProfile)}));
    if(!comparisons.length) continue;
    candidate.dfr.comparisons=comparisons;
    if(comparisons.every(row=>isPreference(row.status)))
      candidate.dfr.comparison=comparisons.every(row=>row.status==='CONFIRMED_PREFERENCE')?
        'CONFIRMED_PREFERENCE':'PROVISIONAL_PREFERENCE';
  }
  const selected = eligible.find(t=>t.dfr?.comparison==='CONFIRMED_CONTINUATION'||isPreference(t.dfr?.comparison)) ??
    eligible.find(t=>preferred.includes(t.TR)) ?? eligible[0];
  const target=selected.dfr?.continuation?.status==='PASS'||isPreference(selected.dfr?.comparison)?selected.dfr.targetShape:null;
  return {fit,shape:target??shape,reach:target?options.handProfile?.reach?.({hand,shape:target}):reach,
    change,transitions,selected,unknown:pass?0:1};
}

function localEvidence(state, picked, held, chord, marks) {
  const context = held.length ? held : state.last ? [state.last] : [];
  const evidence = picked.map((note,index)=>{
    if (chord) return chord;
    const arp = marks.get(note.id);
    if (arp?.kind) return arp;
    const prior = picked[index-1]??context[0];
    if (!prior || prior.key===note.key) return {kind:'calculated',rank:0};
    const ascending = prior.key<note.key;
    const [low,high] = ascending ? [prior,note] : [note,prior];
    const mode = context.includes(prior) && !held.includes(prior) ? (ascending?'up':'down') : 'static';
    const candidate = intervalPair(note.hand,low.key,high.key,mode,low.finger,high.finger);
    return candidate ? {kind:'interval',rank:candidate.P97cost??0,provenance:candidate.provenance}
      : {kind:'calculated',rank:0};
  });
  return {evidence, libraryMiss:evidence.filter(e=>e.kind==='calculated').length,
    libraryRank:evidence.reduce((sum,e)=>sum+e.rank,0)};
}

export function searchHand(contacts, blocked, options) {
  const portions = options.recoverSearch ? options.budgetPortions ?? [] : [];
  if (!Array.isArray(portions) || portions.length>8 ||
      portions.some(n=>!Number.isSafeInteger(n)||n<1)) throw Error('Invalid budget portions');
  const first=runSearch(contacts,blocked,options,portions);
  if (options.fpaIntegration&&first.results.every(row=>row.finger!=null)&&first.fpaCheckpoints?.length&&
      !options.diagnosticRequired&&!options.diagnosticTransitions&&options.fpaAblations?.recovery!==false)
    return reviewCompleteRoutes(first,contacts,blocked,options,portions);
  if (!options.fpaIntegration&&options.fpa && !options.diagnosticRequired && !options.diagnosticTransitions &&
      first.fpaCheckpoint && first.results.every(row=>row.finger!=null)) {
    const {index,state}=first.fpaCheckpoint;
    const allowance=Math.min(first.recovery.limit-first.search.visited,2048);
    if(allowance>0) {
      const candidate=runSearch(contacts,blocked,{...options,fpaReplay:true,
        startAt:{index,state},maxStates:allowance},[]);
      const left=fpaHandRoute(first,'PRIMARY'), right=fpaHandRoute(candidate,'RESTORED');
      const comparison=compareFpa(left,right);
      const decision=decideFpa([left,right]);
      const selected=right.complete&&decision.selected==='RESTORED'&&comparison.direction===-1?candidate:first;
      const event={type:'FPA_QUALITY_REVIEW',checkpoint:index-1,visited:candidate.search.visited,
        assignments:state.records.map(n=>({id:n.id,finger:n.finger})),comparison,
        reason:selected===candidate?decision.reason:'TECHNICAL_FALLBACK',
        selected:selected===candidate?'RESTORED':'PRIMARY',complete:right.complete,
        searchComplete:false,alternatives:[selected===candidate?'PRIMARY':'RESTORED']};
      return {...selected,fpaCheckpoint:undefined,search:{...selected.search,
        visited:first.search.visited+candidate.search.visited,peak:Math.max(first.search.peak,candidate.search.peak)},
        fpa:{...selected.fpa,decision:event},recovery:{...selected.recovery,limit:first.recovery.limit,
          portionsUsed:first.recovery.portionsUsed,events:[...first.recovery.events,event]}};
    }
  }
  delete first.fpaCheckpoint;
  delete first.fpaCheckpoints;
  delete first.fpaRoute;
  if (!options.replayRepeatConflict || first.recovery?.terminalBlocker?.reason!=='FE10_CONFLICT' ||
      (options.diagnosticRequired||options.diagnosticTransitions)) return first;

  // A different traversal order can preserve an earlier compatible FE–10
  // binding. Charge every replay check against the same per-hand allowances.
  const unspent=first.recovery.limit-first.search.visited;
  const pending=portions.slice(first.recovery.portionsUsed);
  if (unspent<=0&&!pending.length) return first;
  const allowance=unspent>0?unspent:pending.shift();
  const replayFields=['manual','missing','libraryTier','libraryRank','activeDiscomfort','preparation','unknownTransition'];
  const second=runSearch(contacts,blocked,{...options,maxStates:allowance,contextualLibrary:false,
    preserveCoverage:false,functionalDfr:false,fpaScheduling:'binding',rankingFields:replayFields,rank:c=>[c[0],c[3],c[1],c[2],c[5],c[6],c[8]]},pending);
  const assigned=result=>result.results.filter(row=>row.finger!=null).length;
  const missedLocks=result=>result.results.filter(row=>row.contact.lock!=null&&row.finger!==row.contact.lock).length;
  const secondWins=assigned(second)>assigned(first)&&missedLocks(second)<=missedLocks(first);
  const best=secondWins?second:first;
  const diagnostic={type:'FE10_ALTERNATIVE_TRAVERSAL',selected:secondWins?'REPLAY':'INITIAL',
    original:{visited:first.search.visited,assigned:assigned(first),blocker:first.recovery.terminalBlocker},
    replay:{visited:second.search.visited,assigned:assigned(second),blocker:second.recovery.terminalBlocker,rank:replayFields}};
  return {...best,fpaCheckpoint:undefined,fpaCheckpoints:undefined,fpaRoute:undefined,search:{...best.search,visited:first.search.visited+second.search.visited,
    pruned:first.search.pruned+second.search.pruned,peak:Math.max(first.search.peak,second.search.peak)},
    recovery:{...best.recovery,events:[...first.recovery.events,diagnostic,...second.recovery.events],
      alternativeTraversal:diagnostic,limit:first.recovery.limit-unspent+second.recovery.limit,
      portionsUsed:first.recovery.portionsUsed+second.recovery.portionsUsed+Number(unspent<=0)}};
}

function reviewCompleteRoutes(first,contacts,blocked,options,portions) {
  const total=(options.maxStates??1_000_000)+portions.reduce((sum,n)=>sum+n,0);
  // Ten percent of the initial work allowance caps planned quality work, even
  // if more budget remains. It may be funded by the supplied later portions.
  const capacity=Math.min(total-first.search.visited,Math.ceil((options.maxStates??1_000_000)/10));
  const timer=performance.now();
  const objective=first.fpaRoute;
  const audited=[{result:first,route:{...objective,id:0}}];
  const reviews=[];
  let visited=0;
  for(const checkpoint of first.fpaCheckpoints) {
    const remaining=capacity-visited;
    if(remaining<=0)break;
    const suffix=first.decisionLayers.length-checkpoint.index;
    const estimate=Math.ceil(first.search.visited*suffix/first.decisionLayers.length);
    if(estimate>remaining&&reviews.length)continue;
    const allowance=remaining;
    const result=runSearch(contacts,blocked,{...options,startAt:checkpoint,maxStates:allowance,
      fpaReplay:true},[]);
    visited+=result.search.visited;
    const full=!result.recovery.terminalBlocker&&result.results.every(row=>row.finger!=null);
    reviews.push({at:checkpoint.state.records[0].id,visited:result.search.visited,
      status:full?'COMPLETE_CONTINUATION':'INCOMPLETE',basis:result.recovery.terminalBlocker?.reason??null});
    if(full&&result.fpaRoute)audited.push({result,route:{...result.fpaRoute,id:audited.length}});
  }
  const finish=audited.length>1?pickFpaRoute(audited.map(r=>r.route),{
    compare:options.fpaAblations?.comparator!==false,library:options.fpaAblations?.library!==false}):{selected:0};
  const selected=audited[finish.selected].result;
  const event={type:'FPA_QUALITY_REVIEW',searched:reviews,compared:audited.length,
    selected:finish.selected?'RESTORED':'PRIMARY',reason:finish.reason??selected.fpa.decision.reason,
    complete:reviews.every(r=>r.status==='COMPLETE_CONTINUATION'),comparison:finish.comparisons??[],
    available:capacity,visited,pending:first.fpaCheckpoints.length-reviews.length};
  let {limit,portionsUsed}=first.recovery;
  while(first.search.visited+visited>limit&&portionsUsed<portions.length)limit+=portions[portionsUsed++];
  const result={...selected,fpa:{...selected.fpa,decision:{...selected.fpa.decision,qualityReview:event},
    stageMs:{...selected.fpa.stageMs,recovery:performance.now()-timer}},
    search:{...selected.search,visited:first.search.visited+visited,
      peak:Math.max(...audited.map(r=>r.result.search.peak))},
    recovery:{...selected.recovery,limit,portionsUsed,
      events:[...first.recovery.events,event]}};
  delete result.fpaRoute;delete result.fpaCheckpoints;delete result.fpaCheckpoint;
  return result;
}

function routeNodes(state) {
  const nodes=[];
  for(let at=state;at?.prev;at=at.prev) nodes.push(at);
  return nodes.reverse();
}

function currentRoute(state,id,options) {
  const path=routeNodes(state);
  const evidence=routeEvidence(path,options);
  const templates=path.flatMap(n=>n.attempts.filter(d=>d.status==='APPLIED'));
  const scope=[...new Set(templates.map(t=>t.structureId))].sort();
  return {...evidence,id,templateCount:templates.length,templateScope:scope.join('|'),
    templateRank:templates.reduce((n,t)=>n+t.rank,0),templates:templates.map(t=>[t.structureId,t.candidateId])};
}

function fpaHandRoute(result,id) {
  const complete=!result.recovery?.terminalBlocker&&result.results.every(row=>row.finger!=null);
  const facts=result.decisionLayers.flatMap(layer=>{
    const attack=layer.attackRefs.join('+');
    return [
      {id:attack+':active-comfort',criteria:['K01'],value:layer.physical.unknown?null:layer.physical.discomfort??0},
      {id:attack+':retained-comfort',criteria:['K01'],
        value:layer.movementEvidence?.positionalUnknown?null:layer.movementEvidence?.positionalDiscomfort??0}
    ];
  });
  return {id,complete,scope:result.results.map(row=>[row.contact.id,String(row.contact.end),row.contact.lock??null]),
    open:result.decisionLayers.some(layer=>layer.fpa?.checks.some(check=>check.status!=='PASS')),facts};
}

function runSearch(contacts,blocked,options,portions) {
  const steps = searchHandSteps(contacts,blocked,options);
  let progress = steps.next();
  for (const portion of portions) {
    if (progress.done) break;
    progress = steps.next(portion);
  }
  return progress.done ? progress.value : steps.next().value;
}

function continuationKey(state) {
  return [state.active.map(c=>[c.id,c.finger]),state.shape.map(c=>[c.key,c.finger]),
    state.last?.id,state.last?.finger,[...state.patterns]];
}

function recoveryKey(state) {
  return JSON.stringify([continuationKey(state),state.plan.map(move=>[move.records.map(n=>[n.id,n.finger,n.reason]),move.evidence,move.decisions]),
    [...state.commitments].map(([at,required])=>[at,[...required]]),[...state.arpEvidence]]);
}

function candidateSummary(state) {
  return {assignments:state.records.map(n=>({id:n.id,finger:n.finger})),group:state.group+1,
    contacts:state.active.map(n=>({id:n.id,finger:n.finger,release:String(n.end)})),
    repetitions:[...state.patterns], pendingLibraryAttacks:state.plan.flatMap(move=>move.records.map(n=>n.id)),
    library:state.attempts.map(d=>({candidateId:d.candidateId,status:d.status}))};
}

// The iterator suspends inside the evaluator, including library lookahead.
// Resume with a positive evaluation allowance, or finish with the best prefix.
export function* searchHandSteps(contacts, blocked, options) {
  const integration=options.fpaIntegration;
  const enabled=feature=>integration&&options.fpaAblations?.[feature]!==false;
  const bindingReplay=options.fpaScheduling==='binding';
  const layers = layersFor(contacts);
  const structures = (options.structuresFor??structuresFor)(layers);
  const patterns = (options.patternsFor??patternsFor)(layers);
  const layerIndex=new Map(layers.map((layer,i)=>[layer,i]));
  const contactsById=new Map(contacts.map(n=>[n.id,n]));
  const targets = new Map();
  for (const segment of [...structures.broken,...(integration?structures.scales??[]:[]),...structures.arps.filter(a=>a.continuous)]) {
    const candidate=[...segment.candidates].sort((a,b)=>a.rank-b.rank)[0];
    if (!candidate) continue;
    const id=segment.ids[candidate.offset];
    const pose=segment.ids.slice(candidate.offset,candidate.offset+candidate.fingers.length)
      .map((id,i)=>({key:contactsById.get(id).key,finger:candidate.fingers[i]}));
    targets.set(id,{id:segment.id,pose:uniqueMapping(pose),passing:segment.kind!=='broken-chord'});
  }
  for (const layer of layers) {
    const chord=[...(structures.chords.get(layer[0].id)??[])].sort((a,b)=>a.rank-b.rank)[0];
    if (chord) targets.set(layer[0].id,{id:'chord:'+layer[0].id,
      pose:layer.map((note,i)=>({key:note.key,finger:chord.fingers[i]}))});
  }
  let nextTarget;
  const future=layers.map(()=>null);
  for (let i=layers.length-1;i>=0;i--) {
    future[i]=nextTarget && nextTarget.index-i<=2 ? nextTarget : null;
    const here=layers[i].map(n=>targets.get(n.id)).find(Boolean);
    if (here) nextTarget={...here,index:i};
  }
  const dfrGoals=options.functionalDfr?layers.map((layer,index)=>{
    const goals=[];
    let end=layer.reduce((until,n)=>n.end.cmp(until)>0?n.end:until,layer[0].end);
    for(let i=index+1;i<layers.length&&goals.length<2;i++) {
      const row=layers[i];
      if(row[0].start.cmp(end)>0||targets.has(row[0].id)||row.length>1) break;
      const repeat=patterns.get(i);
      goals.push(row.map(n=>({...n,repeatPhase:repeat?repeat.key+'#'+repeat.phase:null})));
      if(row[0].end.cmp(end)>0) end=row[0].end;
    }
    return goals;
  }):null;
  const dfrUsage={evaluated:0,compared:0,preferred:0,checks:0,selected:0,selectedProvisionalTransitions:0};
  const width = options.beamWidth ?? 32;
  if (!Number.isInteger(width) || width<1) throw Error('Invalid beam width');
  let limit = options.maxStates ?? 1_000_000;
  if (!Number.isSafeInteger(limit) || limit<1) throw Error('Invalid state budget');
  const rank = options.rank??(cost=>cost);
  const initialCost = rank(Array(options.movementQuality?18:12).fill(0));
  let beam = [{cost:initialCost,active:[],shape:[],patterns:new Map(),plan:[],commitments:new Map(),arpEvidence:new Map(),group:0}];
  let visited=0, pruned=0, peak=1, truncatedAt=null, index=options.startAt?.index??0, stoppedReason=null, stopDecisions=[];
  if(options.startAt) beam=[options.startAt.state];
  const fpaStats={directChecked:0,mandatoryFiltered:0,archived:0,lostToCap:0,deferredByContext:0,effects:{}};
  const readinessMemo=new WeakMap(),reachMemo=new WeakMap();
  const stageMs={generation:0,dfr:0,preparation:0,sieve:0,library:0,comparison:0};
  function availability(state,held,note) {
    let cache=reachMemo.get(state);
    if(!cache){cache=new Map();reachMemo.set(state,cache);}
    if(cache.has(note.id))return cache.get(note.id);
    const start=performance.now();
    const result=earlyReach(state,held,note,fingers,options.handProfile);
    stageMs.dfr+=performance.now()-start;
    fpaStats.directChecked+=result.length;
    cache.set(note.id,result);
    return result;
  }
  function orderedFingers(state,held,note,available) {
    if(!enabled('dfr')||options.fpaScheduling==='binding')return available;
    const reachable=availability(state,held,note);
    const order=['RELAXED','COMFORTABLE','PRACTICAL','UNKNOWN','OUT_OF_RANGE'];
    return available.slice().sort((a,b)=>order.indexOf(reachable[a-1].zone)-order.indexOf(reachable[b-1].zone)||a-b);
  }
  function screen(state,note,finger,at) {
    let cache=readinessMemo.get(state);
    if(!cache){cache=new Map();readinessMemo.set(state,cache);}
    const id=note.id+':'+finger+':'+String(at)+':'+String(note.start);
    if(!cache.has(id)){
      fpaStats.directChecked++;
      cache.set(id,ready({...state,hand:note.hand},{finger,key:note.key,event:note.id,at,deadline:note.start},options.handProfile));
    }
    return cache.get(id);
  }
  const lockedContacts = contacts.filter(n=>n.lock!=null&&!blocked.has(n.id));
  const futureLocks = new Map(lockedContacts.length ? layers.map(layer=>[layer,lockedContacts.filter(lock=>
    lock.start.cmp(layer[0].start)>0 && layer.some(n=>n.end.cmp(lock.start)>0))]) : []);
  const recover = options.recoverSearch === true;
  const recoveryDepth = 64, reservePerLayer = 64, maxReturns = 64;
  const reserveLimit = options.adaptiveReserve ? 128 : reservePerLayer;
  const repeatEnd=new Map([...patterns].filter(([,row])=>row.occurrence===row.count-1)
    .map(([at,row])=>[row.key+'#'+row.phase,at]));
  const repeatAnchors = new Map(), blockedPatterns = new Set(), repeatReturns = new Map();
  let reserveExpansions = 0, peakReservedStates = 0, extraTierEvaluations = 0;
  let extraTierUntil = -1;
  const reserves = new Map(), expanded = new Map(), recoveryEvents = [];
  const pendingReturns = new Set();
  let returns = 0, skippedRechecks = 0, revisitedEvaluations = 0, budgetPauses = 0, portionsUsed = 0;
  let highestLayer = -1, revisiting = false;
  let furthestFailure = null;
  let furthest = {index:0,beam};
  let completing = [];
  const transferChecks=new Map(), qualityReserve=new Map();

  function* inspectBudgeted(state,records,held,layer,library=false) {
    if (visited>=limit && recover) {
      const best = completing.reduce((best,candidate)=>!best||compareCost(candidate.cost,best.cost)<0?candidate:best,null);
      const bestIsAhead = best && (index+1>furthest.index ||
        (index+1===furthest.index && compareCost(best.cost,furthest.beam[0].cost)<0));
      const saved = bestIsAhead ? best : furthest.beam[0];
      const checkpoint = {type:'BUDGET_SUSPENDED',layer:index,attackRefs:layers[index].map(n=>n.id),
        evaluationLayer:layerIndex.get(layer),visited,limit,completeContinuations:completing.length,
        checkpointLayer:bestIsAhead ? index : furthest.index-1,
        checkpoint:saved.records ? candidateSummary(saved) : null};
      recoveryEvents.push(checkpoint);
      budgetPauses++;
      const extra = portionsUsed<8 ? yield checkpoint : undefined;
      if (extra!=null) {
        if (!Number.isSafeInteger(extra)||extra<1||!Number.isSafeInteger(limit+extra)) throw Error('Invalid budget portion');
        limit += extra;
        portionsUsed++;
        recoveryEvents.push({type:'BUDGET_RESUMED',layer:index,visited,limit,additional:extra});
      }
    }
    if (visited>=limit) return {status:'BUDGET',reasons:[{at:String(layer[0].start),code:'SEARCH_BUDGET'}]};
    visited++;
    if (recover && revisiting) revisitedEvaluations++;
    if (index<=extraTierUntil) extraTierEvaluations++;
    if(!integration)return inspect(state,records,held,layer,library);
    const start=performance.now();
    const checked=inspect(state,records,held,layer,library);
    stageMs.sieve+=performance.now()-start;
    return checked;
  }
  function inspect(state,records,held,layer,library=false) {
    if (options.diagnosticRequired && records.some(note=>options.diagnosticRequired.has(note.id) &&
      options.diagnosticRequired.get(note.id)!==note.finger))
      return {status:'REJECTED',reasons:[{code:'DIAGNOSTIC_ROUTE_CONSTRAINT'}]};
    const repetition=patterns.get(layerIndex.get(layer));
    const signature=options.exactRepeats && repetition ? records.map(n=>n.finger??0).join('') : null;
    const key=repetition && repetition.key+'#'+repetition.phase;
    const stored=signature==null?null:state.patterns?.get(key)??options.repeatConstraints?.get(key);
    if(stored!=null&&stored!==signature) return {status:'REJECTED',reasons:[{code:'FE10_CONFLICT',expected:stored}]};
    let carried=state.patterns;
    if(signature!=null&&stored==null) carried=new Map([...(carried??[]),[key,signature]]);
    const picked = records.filter(n=>n.finger!=null);
    for (const future of futureLocks.get(layer)??[]) {
      const conflict = picked.find(n=>n.end.cmp(future.start)>0 && (n.key===future.key || n.finger===future.lock));
      if (conflict) return {status:'REJECTED',reasons:[{at:String(layer[0].start),code:'LOCK_CONFLICT',
        id:conflict.id,lockedId:future.id,lockedFinger:future.lock}]};
    }
    const physical = picked.length ? assessPose(layer[0].hand,[...held,...picked],options.handProfile) : {};
    if(options.functionalDfr&&picked.length&&options.handProfile?.assessPose?.({
      hand:layer[0].hand,contacts:[...held,...picked],at:layer[0].start,held
    })==='FORBIDDEN') physical.reason='HAND_LIMIT';
    if (physical.reason) return {status:'REJECTED',reasons:[{at:String(layer[0].start),code:physical.reason,
      held:held.map(n=>({id:n.id,finger:n.finger,key:n.key}))}]};
    // Legacy experimental shortcut: a pitch-class span dictated a finger
    // pair even inside chords or over held contacts. Current Beginner checks
    // the measured pose above and ranks the sequential-octave convention.
    if (options.movementQuality && !options.profileOctavePolicy) {
      const ids=automaticOctaveViolation(layer[0].hand,[...held,...picked]);
      if (ids) return {status:'REJECTED',reasons:[{at:String(layer[0].start),code:'BEGINNER_OCTAVE_FINGERING_VIOLATION',ids}]};
    }
    let motionOptions=library&&options.evaluateTransition?{...options,library:true}:options;
    if (options.functionalDfr) {
      motionOptions={...motionOptions,dfrGoals:dfrGoals[layerIndex.get(layer)]};
    } else if (options.dfr&&options.handProfile?.assessTrajectory) {
      const index=layerIndex.get(layer);
      const goals=[];
      // A release gap or the next recognized structure is a comparison boundary.
      // A computational cap yields no confirmed preference.
      let end=layer.reduce((time,n)=>n.end.cmp(time)>0?n.end:time,layer[0].end);
      for(let i=index+1;i<layers.length;i++){
        const next=layers[i];
        if(next[0].start.cmp(end)>0||targets.has(next[0].id)) break;
        if(goals.length===12){goals.length=0;break;}
        const repeated=patterns.get(i);
        goals.push(next.map(n=>({...n,repeatPhase:repeated?repeated.key+'#'+repeated.phase:null})));
        for(const n of next) if(n.end.cmp(end)>0) end=n.end;
      }
      motionOptions={...motionOptions,dfrGoals:goals};
    }
    let motion = positionAndTransition(state,picked,held,layer,layer[0].hand,motionOptions);
    const reasons = [];
    if (motion.reason==='TRANSITION_UNMODELLED' && options.mode!=='strict') {
      reasons.push({at:String(layer[0].start),code:motion.reason,from:state.last?.id,to:picked[0]?.id});
      motion = {...motion,reason:null,unknown:1};
    }
    if (motion.reason) return {status:motion.unresolved?'UNRESOLVED':'REJECTED',
      reasons:[{at:String(layer[0].start),code:motion.reason,from:state.last?.id,to:picked[0]?.id,transitions:motion.transitions}]};
    if ((physical.unknown || motion.fit.status==='UNKNOWN') && options.mode==='strict') return {status:'UNRESOLVED',reasons:[{at:String(layer[0].start),code:'UNKNOWN_GEOMETRY'}]};
    if (library && physical.unknown) reasons.push({at:String(layer[0].start),code:'UNKNOWN_GEOMETRY'});
    const quality=options.movementQuality
      ? movementEvidence(layer[0].hand,state,picked,held,motion.shape,options.handProfile) : null;
    return {status:'APPLIED',reasons,records,picked,physical,motion,quality,position:{patterns:carried,active:[...held,...picked],shape:motion.shape,
      reach:motion.reach,last:picked.at(-1)??state.last}};
  }
  // Diagnostic constraints use the same checks as automatic candidates. They
  // do not create manual locks or the policies reserved for manual editing.
  const traceIds = new Set((options.diagnosticNoteIds??[]).slice(0,12));
  const traces = {};
  const traceIndexes = new Map();
  layers.forEach((layer,i)=>{
    for (const n of layer) for (const id of n.ids) if (traceIds.has(id)) traceIndexes.set(id,i);
  });
  const watched=new Map();
  for (const [name,required] of Object.entries(options.diagnosticRoutes??{})) {
    const indexes=layers.flatMap((layer,index)=>layer.some(n=>Object.hasOwn(required,n.id))?[index]:[]);
    if (indexes.length) watched.set(name,{required,first:indexes[0],last:indexes.at(-1),events:[]});
  }
  function watch(layerIndex,stage,state,records,detail) {
    for (const route of watched.values()) {
      if (layerIndex<route.first||layerIndex>route.last) continue;
      let matches=records?.every(n=>!Object.hasOwn(route.required,n.id)||route.required[n.id]===n.finger)??true;
      for (let node=state,i=layerIndex-1;matches&&i>=route.first&&node?.records;node=node.prev,i--)
        matches=node.records.every(n=>!Object.hasOwn(route.required,n.id)||route.required[n.id]===n.finger);
      if (!matches) continue;
      const previous=route.events.at(-1);
      if (previous?.layer===layerIndex&&previous.stage===stage&&JSON.stringify(previous.detail)===JSON.stringify(detail))
        previous.count++;
      else if (route.events.length<2000) route.events.push({layer:layerIndex,stage,detail,count:1});
      else route.truncated=true;
    }
  }
  const prioritize = libraryPriority({layers,structures,placements,inspect:inspectBudgeted,blocked,preserveCoverage:options.preserveCoverage});
  for (;index<layers.length;index++) {
    revisiting=index<=highestLayer;
    highestLayer=Math.max(highestLayer,index);
    const layer = layers[index];
    const pattern = patterns.get(index);
    const next = [];
    completing = next;
    const diagnostics = new Set();
    let unresolvedDecisions=[];
    const sampled=new Map();
    let expandedHere, skippedHere = 0;
    if (recover) {
      expandedHere = expanded.get(index)??new Set();
      expanded.set(index,expandedHere);
    }
    budget: for (const state of beam) {
      if (recover) {
        const key = recoveryKey(state);
        if (expandedHere.has(key)) {skippedRechecks++;skippedHere++;continue;}
        expandedHere.add(key);
      }
      const held = state.active.filter(n=>n.end.cmp(layer[0].start)>0);
      if (watched.size) watch(index,'FRONTIER_ENTRY',state);
      const libraryStarted=integration?performance.now():0;
      const initialChoice = yield* prioritize(index,state,held);
      if(integration)stageMs.library+=performance.now()-libraryStarted;
      if (watched.size&&initialChoice.records) watch(index,'LIBRARY_GATE',state,null,
        {offered:initialChoice.records.map(n=>({id:n.id,finger:n.finger})),
          library:initialChoice.attempts.map(d=>({id:d.candidateId,status:d.status}))});
      const choices = !enabled('library')&&options.contextualLibrary && !initialChoice.budget && !initialChoice.unresolved
        ? yield* contextualChoices(index,state,initialChoice,{layers,width,placements,blocked,inspect:inspectBudgeted,
          ownsLayer:prioritize.ownsLayer,libraryVariants:prioritize.libraryVariants,prioritize,
          fpaDefer:options.fpa&&layers.length<=256,
          compareReach:options.functionalDfr?(initial,alternative,reference)=>{
            const a=planDfrEvidence(initial,alternative,options.handProfile);
            const b=planDfrEvidence(initial,reference,options.handProfile);
            return compareDfrRoutes(a,b);
          }:null}) : [initialChoice];
      if (options.preserveCoverage && !state.plan.length && initialChoice.records &&
          [initialChoice.move,...initialChoice.plan].some(move=>!move||move.records.some(n=>n.finger==null))) {
        // An uncommitted template that withholds an attack cannot veto an
        // independently checked complete calculated placement.
        choices.push({attempts:initialChoice.attempts.map(d=>d.status==='APPLIED'?
          {...d,status:'PARTIAL_TEMPLATE_BYPASSED'}:d),marks:new Map(state.arpEvidence),
          plan:[],commitments:new Map()});
      }
      if(enabled('library')&&!bindingReplay&&!initialChoice.budget&&!state.plan.length&&!state.commitments.size) {
        const subject=initialChoice.attempts.find(row=>row.status==='APPLIED');
        if(subject) {
          choices.push({attempts:[],marks:new Map(),plan:[],commitments:new Map(),fpaDeferred:true,
            context:{outcome:'CALCULATED_COVERAGE_COMPETES',primary:subject.candidateId,structureId:subject.structureId}});
          // Only the best planning representative duplicates the library
          // proof work. Other prefixes are eligible through the reserve.
          if(state===beam[0]) {
            const variants=yield* prioritize.libraryVariants(subject,index,state);
            if(variants) for(const v of variants) choices.push({records:v.plan[0].records,move:v.plan[0],
              plan:v.plan.slice(1),attempts:[v.decision],marks:v.marks,commitments:new Map(),fpaDeferred:true,
              context:{outcome:'LIBRARY_COVERAGE_COMPETES',primary:subject.candidateId,structureId:subject.structureId}});
          }
        }
      }
      if(options.fpa&&(!integration&&layers.length<=256||enabled('library')&&!bindingReplay&&state===beam[0])&&!initialChoice.budget) {
        const overlap=yield* prioritize.competingCoverages(index,state,initialChoice.attempts.find(row=>row.status==='APPLIED'));
        if(overlap) choices.push(...overlap);
      }
      for (const choice of choices) {
        if(choice.fpaDeferred) fpaStats.deferredByContext++;
        if (choice.budget) {
          stopDecisions = choice.attempts; truncatedAt=index;break budget;
        }
        if (choice.unresolved) {
          unresolvedDecisions = choice.attempts;
          diagnostics.add(choice.attempts.at(-1)?.reasons[0]?.code??'UNKNOWN_GEOMETRY');
          continue;
        }
        const candidates=choice.records?[choice.records]:placements(layer,held,blocked,undefined,false,
          integration?(note,available)=>orderedFingers(state,held,note,available):undefined);
        for (const records of candidates) {
          if (watched.size) watch(index,'GENERATED',state,records);
          if(options.fpa&&!integration&&!choice.move&&held.length&&records.some(n=>n.finger!=null&&
            screen(state,n,n.finger,n.start).evidence?.source==='MUSICAL_OBLIGATION')) {
            fpaStats.mandatoryFiltered++;
            diagnostics.add('ACTIVE_CONTACT_CONFLICT');
            continue;
          }
          const checked = choice.move??(yield* inspectBudgeted(state,records,held,layer));
          if (watched.size) watch(index,checked.status,state,records,{reasons:checked.reasons.map(r=>r.code)});
          if (checked.status==='BUDGET') {truncatedAt=index;stopDecisions=choice.attempts;break budget;}
          if(options.traceLayers) for(const record of records) {
            const key=record.id+':'+record.finger+':'+checked.status+':'+(checked.reasons[0]?.code??'');
            if(!sampled.has(key)) sampled.set(key,{id:record.id,finger:record.finger,verdict:checked.status,
              reason:checked.reasons[0]?.code??null,count:0,assessment:checked.physical??null});
            sampled.get(key).count++;
          }
          if (checked.status!=='APPLIED') {diagnostics.add(checked.reasons[0].code);continue;}
          const {picked,physical}=checked;
          const early=enabled('dfr')?picked.map(n=>availability(state,held,n)[n.finger-1]):null;
          const generationStarted=integration?performance.now():0;
          const effects=integration&&!bindingReplay?moveEffects(state,held,picked,checked.motion,early,options.handProfile):integration?[{...checked.motion,effect:checked.motion.selected?.variant??checked.motion.selected?.TR??'RETAIN'}]:[checked.motion];
          if(integration)stageMs.generation+=performance.now()-generationStarted;
          for(const motion of effects) {
          if(integration) {
            fpaStats.effects[motion.effect]=(fpaStats.effects[motion.effect]??0)+1;
            if(watched.size)watch(index,'FPA_EFFECT',state,records,{effect:motion.effect});
          }
          const position={...checked.position,shape:motion.shape,reach:motion.reach};
          const quality=motion.shape===checked.motion.shape?checked.quality:options.movementQuality?
            movementEvidence(layer[0].hand,state,picked,held,motion.shape,options.handProfile):null;
          if(motion.landmarkEvidence==='UNKNOWN'&&quality) {
            quality.positionalUnknown=Math.max(1,quality.positionalUnknown);
            quality.positionalDiscomfort=checked.quality?.positionalDiscomfort??0;
          }
          if (options.exactRepeats && pattern) {
            const prior=state.patterns.get(pattern.key+'#'+pattern.phase);
            if(prior!=null && prior!==records.map(n=>n.finger??0).join('')) {
              diagnostics.add('FE10_CONFLICT');continue;
            }
          }
          const upcoming=future[index];
          const adjacent=layers[index+1];
          const potential=options.movementQuality && picked.length===1 && adjacent?.length===1 &&
            adjacent[0].key!==picked[0].key ? nextFingerPotential(layer[0].hand,position,adjacent[0],options.handProfile) : null;
          const prep=upcoming&&!upcoming.passing&&picked.length ?
            preparation(layer[0].hand,position.shape,upcoming,options.handProfile) : {status:'NO_TARGET',cost:0};
          const {evidence,libraryMiss,libraryRank} = localEvidence(state,picked,held,choice.move?.evidence,choice.marks);
          const signature = records.map(n=>n.finger??0).join('');
          const patternKey = pattern && pattern.key+'#'+pattern.phase;
          const expected = patternKey && state.patterns.get(patternKey);
          const different = expected!=null && Boolean(patternKey) && expected!==signature;
          const registered = patternKey && pattern.occurrence===0;
          const expired = patternKey && pattern.occurrence===pattern.count-1;
          const registeredPatterns = registered||expired ? new Map(state.patterns) : state.patterns;
          if (registered) registeredPatterns.set(patternKey,signature);
          if (expired) registeredPatterns.delete(patternKey);
          const group = state.group+Number(motion.change);
          const accepted = choice.attempts.filter(d=>d.status==='APPLIED');
          const unresolved = choice.attempts.filter(d=>d.status==='UNRESOLVED');
          const handled = new Set([...accepted,...unresolved,...choice.attempts.filter(d=>d.status==='CONTEXTUALLY_SUPERSEDED')].map(d=>d.structureId));
          const fallbacks = new Set(choice.attempts.filter(d=>d.status==='REJECTED'&&!handled.has(d.structureId))
            .map(d=>d.structureId)).size;
          const templateRank = choice.contextRank==null ? accepted.reduce((sum,d)=>sum+d.rank,0) :
            choice.contextRank+accepted.filter(d=>d.structureId!==choice.context.structureId).reduce((sum,d)=>sum+d.rank,0);
          const observed=options.movementQuality?decisionEvidence(physical,quality,motion):null;
          const criteria = [records.filter(n=>n.finger==null && n.lock!=null).length,
            fallbacks+unresolved.length,templateRank,records.length-picked.length,
            Number(different),physical.discomfort??0,prep.cost,motion.fit.softStretch,motion.unknown,Number(motion.change),libraryMiss,libraryRank,
            observed?.positionalDiscomfort??0,observed?.comfortExtension??0,observed?.octaveDeviation??0,
            observed?.sameFingerRelocation??0,observed?.positionalUnknown??0,
            Number(Boolean(potential && !potential.comfortable.length))];
          const prepStarted=integration?performance.now():0;
          const pendingPreparation=integration?new Map(state.pendingPreparation):null;
          const preparedForAttack=integration&&picked.length===1&&pendingPreparation.get(picked[0].id)?.finger===picked[0].finger?
            pendingPreparation.get(picked[0].id):null;
          if(integration) {
            for(const note of layer) pendingPreparation.delete(note.id);
            // The witness predicted a concrete predecessor. An intervening
            // attack can change its free fingers and spatial assumptions.
            for(const [id,action] of pendingPreparation)if(action.status==='PASS')
              pendingPreparation.set(id,{...action,status:'UNKNOWN',reason:'INTERVENING_ACTION_REQUIRES_RECHECK'});
          }
          const target=enabled('preparation')&&upcoming&&upcoming.pose.length?
            layers[upcoming.index].find(n=>n.key===upcoming.pose[0].key):null;
          const witnessed=target?prepareAction(position,motion,picked,{...target,finger:upcoming.pose[0].finger},
            options.handProfile,options.secondsBetween):null;
          if(witnessed)pendingPreparation.set(target.id,witnessed);
          if(integration)stageMs.preparation+=performance.now()-prepStarted;
          const localCost=rank(options.movementQuality?criteria:criteria.slice(0,12));
          const cost=localCost.map((value,i)=>value+state.cost[i]);
          const marks = new Map(choice.marks);
          for (const n of records) marks.delete(n.id);
          next.push({cost,...position,patterns:registeredPatterns,plan:choice.plan,commitments:choice.commitments,
            arpEvidence:marks,attempts:choice.attempts,group,prev:state,records,picked,evidence,motion,physical,pattern,different,
            omissionReasons:choice.marks,prep,quality,potential,localCost,contextualLibrary:choice.context,
            fpaDeferred:state.fpaDeferred||choice.fpaDeferred,
            ...(integration?{pendingPreparation,preparedForAttack,early,newPreparation:witnessed,
              preparedCount:(state.preparedCount??0)+Number(preparedForAttack?.status==='PASS'),
              promisedCount:witnessed?.status==='PASS'?1:0}:{}),
            ...(options.fpa?{origins:[...new Set(choice.attempts.map(row=>row.candidateId).concat(evidence.map(fact=>
              fact.provenance?.rowId??fact.kind)))]}:{})});
          }
        }
        if (choice.comparisonStopped) {truncatedAt=index;break budget;}
      }
    }
    if(enabled('substitution')&&truncatedAt==null&&!next.some(state=>state.cost[1]===0)) {
      for(const state of beam) {
        if(state.cost[1]!==0||state.plan.length||state.commitments.size) continue;
        const held=state.active.filter(n=>n.end.cmp(layer[0].start)>0);
        if(!held.length)continue;
        const exclusive=pruned||diagnostics.has('UNKNOWN_TIME')||diagnostics.has('UNKNOWN_GEOMETRY')?
          'OPEN':'EXHAUSTED';
        const transfers=contactTransfers(state,held,layer,options,exclusive);
        if(transfers.length){
          const current=transferChecks.get(index)??[];
          if(current.length<width)transferChecks.set(index,[...current,...transfers.map(t=>t.event)]);
        }
        for(const {event,after,shape} of transfers) {
          if(event.status!=='PASS') continue;
          const previous={...state,active:after,shape,last:state.last?.id===event.contact?
            after.find(n=>n.id===event.contact):state.last};
          for(const records of placements(layer,after,blocked,undefined,true)) {
            if(records.some(n=>n.finger==null))continue;
            const checked=yield* inspectBudgeted(previous,records,after,layer);
            if(checked.status==='BUDGET'){truncatedAt=index;break;}
            if(checked.status!=='APPLIED')continue;
            const patternKey=pattern&&pattern.key+'#'+pattern.phase;
            const patterns=new Map(checked.position.patterns);
            if(patternKey&&pattern.occurrence===pattern.count-1)patterns.delete(patternKey);
            const motion={...checked.motion,effect:'TR06:'+event.contact+':'+event.to};
            next.push({...checked.position,patterns,motion,records,picked:checked.picked,physical:checked.physical,
              quality:checked.quality,group:state.group+1,cost:state.cost.slice(),pattern,different:false,
              plan:[],commitments:new Map(),arpEvidence:new Map(),prev:state,attempts:[],origins:['FE17'],
              evidence:records.map(()=>({kind:'calculated',rank:0})),
              prep:{status:'SUBSTITUTION',cost:0},omissionReasons:new Map(),pendingPreparation:new Map(),
              preparedCount:state.preparedCount??0,promisedCount:0,substitution:event});
          }
          if(truncatedAt!=null)break;
        }
        if(truncatedAt!=null)break;
      }
    }
    if (traceIndexes.size) for (const [id,i] of traceIndexes) if (i===index) {
      const contact=layer.find(n=>n.ids.includes(id));
      traces[id]={contactId:contact.id, layer:index, candidates:fingers.map(f=>({finger:f,
        found:next.filter(s=>s.records.find(n=>n.id===contact.id)?.finger===f).length}))};
    }
    if (truncatedAt!=null) {
      stoppedReason='SEARCH_BUDGET';
      if (!recover || !next.length) {
        if(recover&&furthest.beam[0]?.records) recoveryEvents.push({
          type:'BUDGET_PREFIX_SAVED',layer:index,visited,completeContinuations:0,
          checkpointLayer:furthest.index-1,checkpoint:candidateSummary(furthest.beam[0])});
        break;
      }
    } else if (!next.length) {
      stoppedReason = skippedHere===beam.length ? 'SEARCH_STATE_ALREADY_EXPANDED' :
        diagnostics.values().next().value??'NO_FEASIBLE_PATH';
      stopDecisions = unresolvedDecisions;
      if (recover) {
        const reasons = diagnostics.size ? [...diagnostics] : [stoppedReason];
        if (!furthestFailure || index>furthestFailure.layer)
          furthestFailure={layer:index,reason:stoppedReason,decisions:stopDecisions};
        recoveryEvents.push({type:'BLOCKED_LAYER',layer:index,attackRefs:layer.map(n=>n.id),
          visited,reasons,skippedRechecks:skippedHere,tested:[...sampled.values()]});
        if (pattern && diagnostics.has('FE10_CONFLICT')) blockedPatterns.add(pattern.key);
        if (returns<maxReturns) {
          const nearest = [...reserves].reverse().find(([at,reserve])=>at<index&&(reserve.ready.length||reserve.deferred.length));
          const anchor = [...repeatAnchors].reverse().find(([at,entry])=>
            at<index && entry.states.length && blockedPatterns.has(entry.key) &&
            (!options.preserveCoverage || !pattern || entry.key!==pattern.key || entry.phase===pattern.phase));
          const direct=options.preserveCoverage && pattern && diagnostics.has('FE10_CONFLICT') &&
            anchor?.[1].key===pattern.key;
          const recent = anchor && (direct || (repeatReturns.get(anchor[1].key)??0)>=4) ? null : nearest;
          if (recent || anchor) {
            const [at,entry] = recent??anchor;
            const depth = index-at;
            extraTierUntil=-1;
            if (recent) {
              if (!entry.ready.length) {
                entry.ready=entry.deferred;
                entry.deferred=[];
                entry.expanded=true;
                reserveExpansions++;
                recoveryEvents.push({type:'BEAM_RESERVE_EXPANDED',layer:index,restoreLayer:at,
                  depth,visited,candidateCount:entry.ready.length});
              }
              if (entry.expanded) extraTierUntil=index;
              beam=entry.ready.splice(0,width);
            } else {
              beam=entry.states.splice(0,width);
            }
            for (const later of reserves.keys()) if (later>at) reserves.delete(later);
            recoveryEvents.push({type:recent?'BEAM_RETURN':'FE10_SIGNATURE_RETURN',layer:index,restoreLayer:at,depth,
              visited,reason:stoppedReason,exclusion:'BEAM_RANK',remaining:recent?entry.ready.length:entry.states.length,
              candidates:beam.map(candidateSummary)});
            returns++;
            if (pattern && (diagnostics.has('FE10_CONFLICT') || blockedPatterns.has(pattern.key)))
              repeatReturns.set(pattern.key,(repeatReturns.get(pattern.key)??0)+1);
            pendingReturns.add(index);
            index = at; // The loop increment resumes immediately after the archived layer.
            stoppedReason=null;
            stopDecisions=[];
            continue;
          }
        }
        recoveryEvents.push({type:'RECOVERY_STOPPED',layer:index,visited,
          reason:returns>=maxReturns?'RETURN_LIMIT':'NO_RESERVED_STATES'});
      }
      break;
    }
    if(!integration&&options.functionalDfr&&dfrGoals[index]?.length) {
      const cohorts=new Map();
      // Compare fully assigned sibling actions with the same leading movement
      // evidence. Existing contact, octave, skill and library criteria stand.
      for(const candidate of next) {
        if(candidate.picked.length!==1||candidate.records.length!==1) continue;
        const cohort=cohorts.get(candidate.prev)??new Map();
        cohorts.set(candidate.prev,cohort);
        const key=candidate.cost.slice(0,preparationRank).join(',')+'|'+candidate.plan.map(m=>m.records.map(n=>n.finger).join('')).join('/');
        const group=cohort.get(key)??[];
        cohort.set(key,group);
        group.push(candidate);
      }
      for(const cohort of cohorts.values()) for(const raw of cohort.values()) {
        const group=[...new Map(raw.map(candidate=>[candidate.picked[0].finger,candidate])).values()];
        if(group.length<2) continue;
        const trial=group.map(candidate=>{
          const forecast=forecastEvidence({hand:layer[0].hand,profile:options.handProfile,
            initial:{active:candidate.active,last:candidate.last,shape:candidate.shape},
            goals:dfrGoals[index],bindings:candidate.patterns,maxChecks:30,summarize:true});
          dfrUsage.evaluated++;
          dfrUsage.checks+=forecast.checked;
          return {candidate,forecast};
        });
        for(const choice of trial) {
          const comparisons=trial.filter(other=>other!==choice).map(other=>({
            finger:other.candidate.picked[0].finger,status:compareDfrRoutes(choice.forecast,other.forecast)
          }));
          dfrUsage.compared+=comparisons.length;
          if(!comparisons.some(row=>isPreference(row.status))) continue;
          // Reuse the preparation criterion rather than adding another cost.
          // The preference only breaks otherwise equal leading criteria.
          const worse=trial.filter(other=>comparisons.some(row=>row.finger===other.candidate.picked[0].finger&&
            isPreference(row.status)));
          const recorded={comparisons,goals:choice.forecast.goals,status:'PROVISIONAL_PREFERENCE',
            witness:choice.forecast.paths};
          choice.candidate.dfrPreference=recorded;
          dfrUsage.preferred++;
          for(const other of worse) other.candidate.dfrOutranked=true;
        }
        for(const {candidate} of trial) {
          if(!candidate.dfrOutranked&&!candidate.dfrPreference) continue;
          candidate.cost[preparationRank]+=Number(Boolean(candidate.dfrOutranked))-candidate.localCost[preparationRank];
        }
        for (const candidate of raw) {
          const preferred=group.find(move=>move.picked[0].finger===candidate.picked[0].finger);
          if(candidate===preferred) continue;
          candidate.cost[preparationRank]=preferred.cost[preparationRank];
          if(preferred.dfrPreference) candidate.dfrPreference=preferred.dfrPreference;
        }
      }
    }
    next.sort((a,b)=>integration?(a.cost[0]-b.cost[0]||a.cost[1]-b.cost[1]||
      (b.preparedCount+b.promisedCount)-(a.preparedCount+a.promisedCount)||
      Number(Boolean(a.fpaDeferred))-Number(Boolean(b.fpaDeferred))||compareCost(a.cost,b.cost)):
      Number(Boolean(a.fpaDeferred))-Number(Boolean(b.fpaDeferred))||compareCost(a.cost,b.cost));
    peak=Math.max(peak,next.length);
    // Exact dominance for equivalent future states avoids repeatedly retaining
    // histories that differ only in completed notes and their output metadata.
    let distinct = next;
    if (!options.exhaustive) {
      const seen = new Map();
      distinct = next.filter(state=>{
        const key = JSON.stringify([...continuationKey(state),...(options.fpa?[...state.commitments].map(([at,required])=>[at,[...required]]):[]),state.plan.map(move=>move.records.map(n=>n.finger)),
          [...state.arpEvidence].map(([id,e])=>[id,e.variant??e.reasonCode]),
          ...(integration&&!bindingReplay?[state.motion.effect,[...state.pendingPreparation].map(([id,p])=>[id,p.finger,p.status]),
            state.preparedCount]:[])]);
        if (seen.has(key)) {
          if(options.fpa) {
            const prior=seen.get(key);
            prior.origins=[...new Set([...prior.origins,...state.origins])];
          }
          return false;
        }
        seen.set(key,state);
        return true;
      });
      pruned += Math.max(0,distinct.length-width);
      if(options.fpa&&distinct.length>width){
        fpaStats.archived+=Math.min(reserveLimit,distinct.length-width);
        fpaStats.lostToCap+=Math.max(0,distinct.length-width-reserveLimit);
      }
      if (recover && distinct.length>width) {
        const archived = distinct.slice(width,width+reserveLimit);
        if(options.fpa) {
          const deferred=distinct.find((row,i)=>i>=width&&row.fpaDeferred);
          if(deferred&&!archived.includes(deferred)) archived.splice(archived.length-1,1,deferred);
        }
        const markArchived = state=>{
          state.diagnostics=diagnostics;
          if (options.traceLayers) state.sampled=sampled;
        };
        archived.forEach(markArchived);
        reserves.set(index,{ready:archived.slice(0,reservePerLayer),deferred:archived.slice(reservePerLayer),expanded:false});
        if(enabled('recovery')&&!options.fpaReplay&&(future[index]||pattern||index>=layers.length-4)) {
          const probe=archived.find(row=>row.prev===distinct[0].prev&&row.records.every(n=>n.finger!=null)&&
            (row.motion.effect!==distinct[0].motion.effect||row.records.some((n,i)=>n.finger!==distinct[0].records[i]?.finger)));
          if(probe){
            if(qualityReserve.size===8)qualityReserve.delete(qualityReserve.keys().next().value);
            qualityReserve.set(index,probe);
          }
        }
      }
      // Keep alternate signatures at the actual binding layer, even if they
      // initially fit in the beam. A later layer can prune all of them.
      if (recover && options.repeatRecovery && pattern?.occurrence===0 && !repeatAnchors.has(index) &&
          (options.preserveCoverage||distinct.length>width)) {
        const signature=state=>state.records.map(record=>record.finger??0).join('');
        const seen=new Set([signature(distinct[0])]);
        const alternatives=[];
        for (const state of distinct.slice(1)) {
          const value=signature(state);
          if (seen.has(value)) continue;
          seen.add(value);
          state.diagnostics=diagnostics;
          if (options.traceLayers) state.sampled=sampled;
          alternatives.push(state);
          if (alternatives.length===Math.max(5,width)) break;
        }
        if (alternatives.length) {
          if (options.preserveCoverage) for (const [at,row] of repeatAnchors)
            if (row.end<index-recoveryDepth) repeatAnchors.delete(at);
          if (repeatAnchors.size===96) repeatAnchors.delete(repeatAnchors.keys().next().value);
          repeatAnchors.set(index,{key:pattern.key,phase:pattern.phase,
            end:repeatEnd.get(pattern.key+'#'+pattern.phase),states:alternatives});
        }
      }
      if(enabled('library')&&width>1&&options.fpaScheduling!=='binding') {
        const representative=distinct.find((s,i)=>i>=width&&s.fpaDeferred&&s.records.every(n=>n.finger!=null));
        if(representative&&!distinct.slice(0,width).some(s=>s.fpaDeferred)) distinct[width-1]=representative;
      }
      distinct = distinct.slice(0,width);
    }
    if (traceIndexes.size) for (const [id,i] of traceIndexes) if (i===index)
      for (const candidate of traces[id].candidates) candidate.retained=distinct.filter(s=>
        s.records.find(n=>n.id===traces[id].contactId)?.finger===candidate.finger).length;
    if (watched.size) {
      const retained=new Set(distinct), preferred=distinct[0]?.cost;
      for (const state of next) {
        const field=preferred?.findIndex((value,i)=>value!==state.cost[i])??-1;
        watch(index,retained.has(state)?'RETAINED':'PRUNED',state.prev,state.records,
          {vector:state.cost,preferred,field:field<0?null:options.rankingFields?.[field]??field});
      }
    }
    for (const state of distinct) {
      state.diagnostics = diagnostics;
      if(options.traceLayers) state.sampled=sampled;
    }
    beam = distinct;
    if (recover) {
      if (index+1>furthest.index || (index+1===furthest.index && compareCost(beam[0].cost,furthest.beam[0].cost)<0))
        furthest={index:index+1,beam};
      if (pendingReturns.delete(index)) recoveryEvents.push({type:'BEAM_RECOVERED',layer:index,visited,
        completeContinuations:next.length,candidate:candidateSummary(beam[0])});
      const floor = furthest.index-recoveryDepth;
      for (const at of reserves.keys()) if (at<floor) reserves.delete(at);
      for (const at of expanded.keys()) if (at<=floor) expanded.delete(at);
      peakReservedStates=Math.max(peakReservedStates,
        [...reserves.values()].reduce((count,r)=>count+r.ready.length+r.deferred.length,0)+
        [...repeatAnchors.values()].reduce((count,r)=>count+r.states.length,0));
      if (truncatedAt!=null) {
        recoveryEvents.push({type:'BUDGET_PREFIX_SAVED',layer:index,visited,completeContinuations:next.length,
          checkpoint:candidateSummary(beam[0])});
        index++;
        break;
      }
    }
  }
  let terminalLayer = truncatedAt??index;
  if (recover && (furthest.index>index || (furthest.index===index && furthest.beam!==beam &&
    compareCost(furthest.beam[0].cost,beam[0].cost)<0))) {
    recoveryEvents.push({type:'FURTHEST_PREFIX_RESTORED',layer:index,checkpointLayer:furthest.index-1,visited});
    beam=furthest.beam;
    index=furthest.index;
    if (truncatedAt==null && furthestFailure?.layer===index) {
      terminalLayer=index;
      stoppedReason=furthestFailure.reason;
      stopDecisions=furthestFailure.decisions;
    }
  }
  let fpaDecision,fpaRoute;
  if(integration&&beam[0]?.prev) {
    const comparatorStarted=performance.now();
    const candidates=beam.map((state,i)=>currentRoute(state,i,options));
    fpaDecision=pickFpaRoute(candidates,{compare:enabled('comparator'),library:enabled('library')});
    fpaDecision.horizon={first:candidates[0].scope[0],last:candidates[0].scope.at(-1),
      reason:index===layers.length?'END_OF_HAND':'SEARCH_INCOMPLETE',
      releaseThroughQ:String(contacts.reduce((last,n)=>last.cmp(n.end)<0?n.end:last,contacts[0].end)),
      openRepeats:[...beam[fpaDecision.selected].patterns.keys()],
      openChecks:candidates[fpaDecision.selected].open,complete:!pruned&&index===layers.length};
    const {path,...objective}=candidates[fpaDecision.selected];
    fpaRoute=objective;
    fpaDecision.routes=candidates.map(({id,coverage,locks,open,templates,substitutions})=>
      ({id,coverage,locks,open,templates,substitutions}));
    beam=[beam[fpaDecision.selected],...beam.filter((_,i)=>i!==fpaDecision.selected)];
    stageMs.comparison+=performance.now()-comparatorStarted;
  }
  const route=routeNodes(beam[0]);
  const fpaCheckpoints=[...qualityReserve].reverse().filter(([at,state])=>
    at<route.length-1&&route[at]?.prev===state.prev&&route[at]!==state).map(([at,state])=>({index:at+1,state}));
  let fpaCheckpoint;
  if(!integration&&options.fpa&&!options.fpaReplay&&index===layers.length&&
      (!integration&&layers.length<=256||enabled('recovery'))) {
    // Existing reserve can be reopened after a complete solution. Prefer an
    // earlier context which still has a library target, while bounding replay.
    for(const [at,reserve] of [...reserves].reverse()) {
      if(!future[at]||at>=layers.length-2) continue;
      const state=[...reserve.ready,...reserve.deferred].find(row=>row.prev===route[at]?.prev&&row.records.every(n=>n.finger!=null)&&
        row.records.some((n,i)=>n.finger!==route[at].records[i]?.finger));
      if(state){fpaCheckpoint={index:at+1,state};break;}
    }
  }
  const closedLibrary=route.flatMap(state=>state.attempts)
    .filter(row=>row.status==='APPLIED');

  const results=[],transitions=[],patternExceptions=[], patternOccurrences=[], libraryDecisions=[], decisionLayers=[];
  const chosenDecisions = traceIndexes.size ? route.flatMap(state=>state.attempts) : [];
  for (const [index,state] of route.entries()) {
    for (const [id,i] of traceIndexes) if (i===index) {
      const layer=layers[index];
      const trace=traces[id]??={contactId:layer.find(n=>n.ids.includes(id)).id,layer:index,
        prefixNotReplayed:true,candidates:fingers.map(finger=>({finger}))};
      const contact=layer.find(n=>n.id===trace.contactId);
      const held=state.prev.active.filter(n=>n.end.cmp(contact.start)>0);
      trace.selected=state.records.find(n=>n.id===contact.id)?.finger;
      trace.ranking=state.cost.map((value,i)=>value-state.prev.cost[i]);
      trace.rankingFields=options.rankingFields??['lockMiss','structureMiss','libraryRank','missing','patternChange','activeDiscomfort',
        'preparation','positionStretch','unknownTransition','positionChange','intervalMiss','intervalRank'];
      const evidence=state.picked.map((n,i)=>[n.id,state.evidence[i]]).find(([id])=>id===contact.id)?.[1];
      trace.selectedEvidence=evidence;
      trace.selectedReason=evidence?.structureId?'HIGHEST_ADMITTED_LIBRARY_PATH':'BEST_RETAINED_SEARCH_PATH';
      trace.library=chosenDecisions.filter(d=>d.structureId===evidence?.structureId||state.attempts.includes(d));
      trace.musicalStructure=structures.broken.find(s=>s.ids.includes(contact.id))??
        structures.arps.find(s=>s.ids.includes(contact.id))??targets.get(layer[0].id)?.id??null;
      for (const candidate of trace.candidates) {
        const records=state.records.map(n=>n.id===contact.id?{...n,finger:candidate.finger}:n);
        const checked=contact.lock!=null&&contact.lock!==candidate.finger?
          {status:'REJECTED',reasons:[{code:'LOCK_CONFLICT'}]}:inspect(state.prev,records,held,layer,true);
        const upcoming=future[index];
        candidate.localStatus=checked.status;
        candidate.assessmentScope='COUNTERFACTUAL_FROM_SELECTED_PREDECESSOR';
        candidate.reasons=checked.reasons;
        candidate.position=checked.motion?.fit;
        candidate.incoming=checked.motion?.transitions;
        candidate.active=checked.physical;
        if (checked.quality) candidate.movementEvidence=checked.quality;
        if (checked.position && upcoming) {
          candidate.preparation=preparation(contact.hand,checked.position.shape,upcoming,options.handProfile);
          const entry=layers[upcoming.index];
          if (entry.every((n,j)=>upcoming.pose[j]?.key===n.key)) {
            const onsetHeld=checked.position.active.filter(n=>n.end.cmp(entry[0].start)>0);
            const outgoing=inspect(checked.position,entry.map((n,j)=>({...n,finger:upcoming.pose[j].finger})),
              onsetHeld,entry,true);
            candidate.outgoing={status:outgoing.status,reasons:outgoing.reasons,transition:outgoing.motion?.transitions,
              position:outgoing.motion?.fit};
          }
        }
        if (checked.position) {
          const interval=localEvidence(state.prev,checked.picked,held,null,new Map());
          candidate.criteria={activeDiscomfort:checked.physical.discomfort??0,
            positionStretch:checked.motion.fit.softStretch,positionChange:Number(checked.motion.change),
            unknownTransition:checked.motion.unknown,preparation:candidate.preparation?.cost??0,
            intervalMiss:interval.libraryMiss,intervalRank:interval.libraryRank};
        }
        candidate.outcome=candidate.finger===trace.selected?'SELECTED':
          candidate.found && !candidate.retained?'SEARCH_PRUNED':
          candidate.retained?'OTHER_PATH_SELECTED':trace.prefixNotReplayed?'PREFIX_NOT_REPLAYED':checked.status==='APPLIED' && evidence?.structureId?
            'NOT_ON_ADMITTED_LIBRARY_PATH':checked.status;
      }
    }
    libraryDecisions.push(...state.attempts);
    const groupId = contacts[0].hand+':'+(state.group+1);
    if(options.functionalDfr&&state.dfrPreference) dfrUsage.selected++;
    if(options.functionalDfr&&state.motion.selected?.dfr?.comparison==='PROVISIONAL_PREFERENCE') dfrUsage.selectedProvisionalTransitions++;
    if(options.traceLayers) decisionLayers.push({
      attackRefs:state.records.map(n=>n.id), atQ:String(state.records[0].start),groupId,
      priorContacts:state.prev.active.filter(n=>n.end.cmp(state.records[0].start)>0)
        .map(n=>({id:n.id,key:n.key,finger:n.finger,end:String(n.end)})),
      selected:state.records.map(n=>({id:n.id,finger:n.finger})),
      ...(state.dfrPreference?{dfrPreference:state.dfrPreference}:{}),
      ...(options.dfr?{dfrFrame:{at:state.records[0].start,before:state.prev.shape,after:state.shape,
        active:state.prev.active,last:state.prev.last,played:state.picked}}:{}),
      testedAlternatives:[...state.sampled.values()], physical:state.physical, ...(state.quality?{movementEvidence:state.quality,...(options.preserveCoverage?{observations:
        describeMovement(contacts[0].hand+':'+state.records[0].start,state.physical,state.quality,state.motion)}:{})}:{}), positionFit:state.motion.fit, preparation:state.prep, ...(state.potential?{nextFingerPotential:state.potential}:{}),
      ...(options.fpa?{fpa:(()=>{
        const event=state.records[0];
        const next=future[index];
        const goals=next?layers[next.index].flatMap(note=>next.pose.filter(p=>p.key===note.key)
          .map(p=>({...note,finger:p.finger}))):[];
        const query=state.picked.map(n=>screen(state.prev,n,n.finger,n.start));
        const prepare=preparationRequirements(next?.id,goals,next?.index);
        const checks=[
          verification('MUSICAL',state.records.every(n=>n.finger!=null)?'PASS':'FAIL','CANONICAL_CONTACTS'),
          verification('PHYSICAL',state.physical.unknown||state.motion.fit.status==='UNKNOWN'?'UNKNOWN':'PASS','HAND_PROFILE'),
          verification('TIMING',state.motion.unknown?'UNKNOWN':'PASS','MUSICAL_TIME'),
          verification('PEDAGOGICAL',state.motion.selected?'UNKNOWN':'PASS','BEGINNER')
        ];
        return {event:event.id,phase:'ATTACK',atQ:String(event.start),profile:options.handProfile?.version??'author-1',
          active:state.active.map(n=>({id:n.id,key:n.key,owner:n.finger,release:String(n.end)})),
          landmarks:state.shape.map(n=>({key:n.key,finger:n.finger,obligatory:state.active.some(c=>c.id===n.id)})),
          group:groupId,origins:state.origins,openStructures:(structures.motorCandidates??[]).filter(m=>m.attackRefs.includes(event.id)).map(m=>m.id),
          repeat:[...state.patterns],last:state.last?.id,checks,
          ...(integration?{early:state.early,effect:state.motion.effect,pending:state.newPreparation,prepared:state.preparedForAttack,substitution:state.substitution,transferChecks:transferChecks.get(index)??[]}:{}),
          rejections:[...state.diagnostics].map(rejectionEvidence),ready:query,
          basis:state.contextualLibrary?.outcome==='REFERENCE_AT_LOWER_BOUND'&&state.attempts.some(row=>row.status==='APPLIED')?
            {reason:'DEFAULT_BY_POLICY',rule:'FE19_CONTEXTUAL_LIBRARY_PRIORITY',scope:'LOCAL_TEMPLATE_AND_EXIT'}:
            {reason:'TECHNICAL_FALLBACK',scope:'BOUNDED_SEARCH',comparisonComplete:false},
          requirements:prepare.map(r=>({...r,deadline:String(r.deadline),
            readiness:screen(state,{id:r.event,start:r.deadline,key:r.key,hand:event.hand},r.finger,event.start)})),
          transitions:state.motion.transitions.map(tr=>transitionContract(tr,{ready:query,
            window:tr.dfr?.L3?.time,requirements:[]}))};
      })()}:{}),
      transitions:state.motion.transitions, rejectedReasons:[...state.diagnostics],
      libraryDecisions:state.attempts,...(state.contextualLibrary?{contextualLibrary:state.contextualLibrary}:{}), cumulativeOrder:state.cost
    });
    const diagnostic = ['FE10_CONFLICT','HAND_LIMIT','ACTIVE_CONTACT_CONFLICT','UNKNOWN_GEOMETRY','UNKNOWN_TIME']
      .find(code=>state.diagnostics.has(code));
    let i=0;
    for (const note of state.records) results.push({contact:note,finger:note.finger, groupId:note.finger==null?null:groupId,
      reasonCode:note.finger==null ? state.omissionReasons.get(note.id)?.reasonCode??note.reason??(state.active.length===5?'ACTIVE_CONTACT_CONFLICT':diagnostic??'NO_FEASIBLE_PATH') : null,
      confidence:note.finger==null ? null : state.physical.unknown||state.motion.unknown||state.motion.fit.status==='UNKNOWN'?'UNKNOWN':'MODEL_PASS',
      evidence:note.finger==null ? null : state.evidence[i++]});
    if (state.motion.selected) transitions.push({at:String(state.records[0].start),groupId,
      from:state.prev.last.id,to:state.picked[0].id,selected:state.motion.selected,alternatives:state.motion.transitions});
    if (state.pattern) patternOccurrences.push({at:state.records[0].id,key:state.pattern.key,phase:state.pattern.phase,
      occurrence:state.pattern.occurrence,entry:state.pattern.entry,exit:state.pattern.exit,signature:state.records.map(n=>n.finger??0).join('')});
    if (state.different) patternExceptions.push({at:state.records[0].id,reason:state.records.some(n=>n.lock!=null)?'MANUAL_OR_CONTEXT_CONFLICT':'SHARED_PATH_NOT_RETAINED'});
  }
  for (const [offset,layer] of layers.slice(index).entries()) for (const note of layer) results.push({
    contact:note,finger:null,reasonCode:blocked.get(note.id)??(
      options.traceLayers&&((truncatedAt==null&&offset>0)||(recover&&truncatedAt!=null&&index+offset>truncatedAt))?'UPSTREAM_UNRESOLVED':stoppedReason)});
  for (const [id,index] of traceIndexes) if (index>=route.length)
    traces[id]={...traces[id],status:truncatedAt!=null?'SEARCH_BUDGET':stoppedReason,layer:index};
  const substitutions=route.flatMap(state=>state.substitution?[state.substitution]:[]);
  const fpa=options.fpa?{stats:fpaStats,stageMs,transferChecks:[...transferChecks],decision:fpaDecision??{reason:'TECHNICAL_FALLBACK',
    complete:false,scope:'BOUNDED_SEARCH',possibleLibrarySources:[...new Set(closedLibrary.map(row=>row.candidateId))]},
    deferred:integration?[]:['TR06'],openChecks:decisionLayers.reduce((sum,layer)=>sum+layer.fpa.checks.filter(check=>check.status!=='PASS').length,0)}:null;
  return {results,...(substitutions.length?{substitutions}:{}),...(fpa?{fpa,fpaCheckpoint,fpaCheckpoints,fpaRoute}:{}),...(traceIds.size?{addressed:traces}:{}),
    ...(options.functionalDfr?{dfrUsage}:{}),...(watched.size?{routeAudit:Object.fromEntries(watched)}:{}),libraryDecisions:[...libraryDecisions,...stopDecisions.map(d=>d.status==='APPLIED'?{...d,status:'FEASIBLE_UNCOMMITTED'}:d)],groups:[...new Set(results.map(r=>r.groupId).filter(Boolean))],transitions,patternExceptions,patternOccurrences,
    structures:{chords:[...structures.chords].map(([id,c])=>({id,matches:c.length})),arpeggios:structures.arps,brokenChords:structures.broken},
    ...(options.traceLayers?{motorCandidates:structures.motorCandidates,decisionLayers}:{}),
    ...(recover?{recovery:{events:recoveryEvents,returns,revisitedEvaluations,skippedRechecks,budgetPauses,portionsUsed,
      limit,recoveryDepth,reservePerLayer,reserveLimit,reserveExpansions,peakReservedStates,extraTierEvaluations,maxReturns,completedLayers:route.length,
      terminalBlocker:stoppedReason ? {layer:terminalLayer,reason:stoppedReason,attackRefs:layers[terminalLayer].map(n=>n.id)} : null}}:{}),search:{visited,pruned,peak,truncatedAt}};
}
