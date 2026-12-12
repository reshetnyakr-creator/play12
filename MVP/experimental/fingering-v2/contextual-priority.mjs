import {decisionEvidence} from './movement-evidence.mjs';

// The experiment uses a componentwise comparison, with no conversion of
// uncertainty, discomfort, and movement into a single score.
const complete = move=>move?.status==='APPLIED' && move.records.every(note=>note.finger!=null);
const dimensions=['activeDiscomfort','activeUnknown','positionalDiscomfort','comfortExtension','octaveDeviation',
  'sameFingerRelocation','transitionRequired','unconfirmedMovement'];
const zero=dimensions.map(()=>0);
const figures=move=>{
  const evidence=decisionEvidence(move.physical,move.quality,move.motion);
  return dimensions.map(field=>evidence[field]);
};
const comfortColumns=6;
const sum = (a,b)=>a.map((value,i)=>value+b[i]);
const signature = move=>move.records.map(note=>note.finger).join('');
const heldSignature = notes=>JSON.stringify(notes.map(note=>[note.id,note.finger]));

function evidence(plan,edge) {
  return [figures(plan[0]),plan.slice(1).map(figures).reduce(sum,zero),edge?figures(edge):zero];
}

const noWorse = (a,b)=>a.every((value,i)=>value<=b[i]);
const better = (a,b)=>noWorse(a,b)&&a.some((value,i)=>value<b[i]);

function dominates(a,b) {
  // Comfort and physical evidence must hold at each phase. A required
  // movement can move between phases if the whole phrase is simpler.
  const comparable = a.every((phase,p)=>noWorse(phase.slice(0,comfortColumns),b[p].slice(0,comfortColumns)));
  return comparable && better(a.reduce(sum),b.reduce(sum));
}

// Only a full, feasible alternative with a compatible exit can compete.
// Both branches still go through the ordinary search, repeat and lock checks.
export function* contextualChoices(index,state,primary,{layers,width,placements,blocked,inspect,libraryVariants,ownsLayer,prioritize,compareReach,fpaDefer}) {
  const applied=primary.attempts.filter(d=>d.status==='APPLIED');
  const subject=applied[0];
  const reference=[primary.move,...primary.plan];
  const incomplete=()=>[{...primary,comparisonStopped:true,
    context:{outcome:'COMPARISON_BUDGET',structureId:subject.structureId}}];
  if (applied.length!==1 || primary.attempts.some(d=>d.status==='UNRESOLVED') || state.plan.length || state.commitments.size || !reference.every(complete)) return [primary];
  const end=index+reference.length-1, exit=layers[end+1];
  if (layers.slice(index+1,end+1).some((_,offset)=>ownsLayer(index+1+offset))) {
    return [{...primary,context:{outcome:'UNCOMPARED_LIBRARY_BOUNDARY',structureId:subject.structureId}}];
  }

  function* exits(position) {
    if (!exit) return [{move:null,held:[]}];
    const held=position.active.filter(note=>note.end.cmp(exit[0].start)>0);
    const moves=[];
    if (ownsLayer(end+1)) {
      const choice=yield* prioritize(end+1,{...position,plan:[],commitments:new Map(),arpEvidence:new Map()},held);
      if (choice.budget) return null;
      if (choice.unresolved) return moves;
      if (choice.records) {
        const library=JSON.stringify(choice.attempts.filter(row=>row.status==='APPLIED').map(row=>row.candidateId));
        return complete(choice.move)?[{move:choice.move,held,library}]:moves;
      }
    }
    for (const records of placements(exit,held,blocked)) {
      if (records.some(note=>note.finger==null)) continue;
      const move=yield* inspect(position,records,held,exit,false);
      if (move.status==='BUDGET') return null;
      if (complete(move)) moves.push({move,held});
    }
    return moves;
  }
  const referenceExits=yield* exits(reference.at(-1).position);
  if (!referenceExits) return incomplete();
  const baseline=referenceExits.map(({move,held,library})=>({
    exit:move?signature(move):null,held:heldSignature(held),library,evidence:evidence(reference,move),move
  }));
  // A perfect measured reference cannot be strictly improved by this comparison.
  if (!baseline.length || baseline.some(row=>row.evidence.flat().every(value=>value===0)))
    return [{...primary,context:{outcome:baseline.length?'REFERENCE_AT_LOWER_BOUND':'EXIT_UNRESOLVED',
      structureId:subject.structureId,baseline:baseline.map(({move,...row})=>row)}}];

  const baselinePlanComfort=reference.map(move=>figures(move).slice(0,comfortColumns));
  const referencePositionUnknown=reference.map(step=>step.quality?.positionalUnknown??0);
  const keepsComfort=(step,offset)=>noWorse(figures(step).slice(0,comfortColumns),baselinePlanComfort[offset]) &&
    (!offset || (step.quality?.positionalUnknown??0)<=referencePositionUnknown[offset]);

  let frontier=[{plan:[],position:state,criteria:zero}];
  const filteredByComfort=[], pending=[];
  function preserve(plan,decision,marks) {
    if(!fpaDefer||pending.length>=width) return;
    const fingerprint=plan.map(signature).join('/');
    if(!pending.some(row=>row.fingerprint===fingerprint)) pending.push({plan,decision,marks,fingerprint});
  }
  for (let at=index;at<=end;at++) {
    const layer=layers[at], next=[];
    let comfortFailures=0;
    for (const branch of frontier) {
      const held=branch.position.active.filter(note=>note.end.cmp(layer[0].start)>0);
      for (const records of placements(layer,held,blocked)) {
        if (records.some(note=>note.finger==null)) continue;
        const move=yield* inspect(branch.position,records,held,layer,false);
        if (move.status==='BUDGET') return incomplete();
        if (!complete(move)) continue;
        if (!keepsComfort(move,at-index)) {comfortFailures++;preserve([...branch.plan,move]);continue;}
        next.push({plan:[...branch.plan,move],position:move.position,criteria:sum(branch.criteria,figures(move))});
      }
    }
    const vectors=[...new Map(next.map(branch=>[branch.criteria.join(','),branch.criteria])).values()];
    const nondominated=new Set(vectors.filter(v=>!vectors.some(other=>better(other,v))).map(v=>v.join(',')));
    const preferred=[], deferred=[];
    for (const branch of next)
      (nondominated.has(branch.criteria.join(','))?preferred:deferred).push(branch);
    frontier=[...preferred,...deferred].slice(0,width);
    filteredByComfort.push({layer:at,count:comfortFailures});
  }

  const variants=yield* libraryVariants(subject,index,state);
  if (!variants) return incomplete();
  const candidates=[...variants,...frontier];
  const alternatives=[], comparisons=[];
  const primaryPlan=reference.map(signature).join('/');
  for (const {plan,decision,marks} of candidates) {
    if (plan.length!==reference.length || !plan.every(complete) || plan.map(signature).join('/')===primaryPlan) continue;
    if (!plan.every(keepsComfort)) {
      preserve(plan,decision,marks);
      comparisons.push({candidateId:decision?.candidateId??null,fingers:plan.map(signature),
        outcome:'PRIORITY_RETAINED',reason:'CURRENT_MOVEMENT_WORSE'});
      continue;
    }
    const outgoing=yield* exits(plan.at(-1).position);
    if (!outgoing) return incomplete();
    const comparisonsForPlan=outgoing.map(({move,held,library})=>{
      const exitFinger=move?signature(move):null;
      const standard=baseline.find(row=>row.exit===exitFinger && row.held===heldSignature(held) && row.library===library);
      if(!standard) return null;
      const observed=evidence(plan,move);
      const tied=observed.every((phase,p)=>phase.every((value,i)=>value===standard.evidence[p][i]));
      const reach=tied&&compareReach?compareReach(state,[...plan,...(move?[move]:[])],
        [...reference,...(standard.move?[standard.move]:[])]):null;
      return {exit:exitFinger,library,alternative:observed,primary:standard.evidence,reach,
        dominates:dominates(observed,standard.evidence)||['CONFIRMED_PREFERENCE','PROVISIONAL_PREFERENCE'].includes(reach)};
    }).filter(Boolean);
    const witness=comparisonsForPlan.find(row=>row.dominates);
    const contextual={candidateId:decision?.candidateId??null, fingers:plan.map(signature),
      outcome:witness?'STRICTLY_BETTER':'PRIORITY_RETAINED',witness,comparisons:comparisonsForPlan};
    comparisons.push(contextual);
    if (!witness) {preserve(plan,decision,marks);continue;}
    const attempts=primary.attempts.map(row=>row===subject?{...row,status:'CONTEXTUALLY_SUPERSEDED'}:row);
    if (decision) attempts.push(decision);
    const exitChoice=outgoing.find(row=>(row.move?signature(row.move):null)===witness.exit);
    const exitMove=exitChoice?.library?null:exitChoice?.move;
    alternatives.push({records:plan[0].records,move:plan[0],plan:[...plan.slice(1),...(exitMove?[exitMove]:[])],
      commitments:new Map(),marks:marks??new Map(state.arpEvidence),attempts,context:contextual,contextRank:subject.rank});
  }
  const context={structureId:subject.structureId,primaryCandidate:subject.candidateId,
    dimensions,
    phases:['entry','interior','exit'],baseline:baseline.map(({move,...row})=>row),comparisons,filteredByComfort};
  return [{...primary,context:{...context,outcome:'PRIMARY_RETAINED_IN_SEARCH'}},
    ...alternatives.slice(0,width).map(choice=>({...choice,context:{...context,outcome:'CONTEXTUAL_ALTERNATIVE',
      selected:choice.context}})),
    ...pending.map(({plan,decision,marks})=>({
      records:plan[0].records,move:plan[0],plan:plan.slice(1),commitments:new Map(),
      marks:marks??new Map(state.arpEvidence),fpaDeferred:true,
      attempts:[...primary.attempts.map(row=>row===subject?{...row,status:'FEASIBLE_UNCOMPARED'}:row),
        ...(decision?[decision]:[])],
      context:{structureId:subject.structureId,primaryCandidate:subject.candidateId,
        outcome:'DEFERRED_CONTEXT_COMPARISON',fingers:plan.map(signature)}
    }))];
}
