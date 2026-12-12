// Feasibility is local to the incoming search state, including active contacts.
// A library decision is made before generating any freely calculated moves.
export function libraryPriority({layers, structures, placements, inspect, blocked, preserveCoverage=false}) {
  const layerById = new Map(layers.flatMap((notes,index)=>notes.map(n=>[n.id,index])));
  const starts = new Map();
  const brokenIds = new Set(structures.broken.flatMap(s=>s.ids));
  const segments = [...structures.broken,...(structures.scales??[]),...structures.arps.filter(a=>a.continuous ||
    !a.ids.every(id=>brokenIds.has(id))).map(a=>({...a,kind:'arpeggio'}))];
  for (const segment of segments) {
    const index = layerById.get(segment.ids[0]);
    if (!starts.has(index)) starts.set(index,[]);
    starts.get(index).push(segment);
  }

  function* attempt(fingers, layer, state, held) {
    const records = layer.map((n,i)=>({...n,finger:fingers[i]}));
    const conflicts = [];
    for (const n of records) {
      if (blocked.has(n.id)) conflicts.push({id:n.id,code:blocked.get(n.id)});
      if (n.lock!=null && n.lock!==n.finger) conflicts.push({id:n.id,code:'LOCK_CONFLICT',lockedFinger:n.lock});
    }
    if (conflicts.length) return {status:'REJECTED',reasons:conflicts};
    return yield* inspect(state, records, held, layer,true);
  }

  function decision(structureId, candidate, result) {
    return {structureId,kind:candidate.kind??(structureId.startsWith('broken:')?'broken-chord':structureId.startsWith('arp:')?'arpeggio':'chord'),candidateId:candidate.variant??candidate.provenance.rowId,
      rank:candidate.rank,fingers:candidate.fingers,provenance:candidate.provenance,
      status:result.status,reasons:result.reasons??[]};
  }

  function* chord(index,state,held) {
    const layer = layers[index];
    const id = 'chord:'+layer[0].id;
    const candidates = structures.chords.get(layer[0].id);
    if (!candidates?.length) return null;
    const decisions = [];
    for (const candidate of [...candidates].sort((a,b)=>a.rank-b.rank)) {
      const result = yield* attempt(candidate.fingers,layer,state,held);
      decisions.push(decision(id,candidate,result));
      if (result.status==='APPLIED') return {...result,decisions,rank:candidate.rank,
        evidence:{kind:'chord',rank:candidate.rank,provenance:candidate.provenance,structureId:id}};
      if (result.status==='BUDGET' || (result.status==='UNRESOLVED'&&!preserveCoverage))
        return {...result,decisions};
    }
    return {status:'FALLBACK',decisions};
  }

  // A finite segment is checked as a unit. A successful path is carried to its
  // end so pruning cannot turn an untested suffix into a calculated fallback.
  function* prove(index,end,state,required) {
    const layer = layers[index];
    const held = state.active.filter(n=>n.end.cmp(layer[0].start)>0);
    const choice = yield* chord(index,state,held);
    if (choice && !['APPLIED','FALLBACK'].includes(choice.status)) return choice;
    const fixed = required.get(index)??new Map();
    const failures = [];
    let unresolved = null;
    let bestPartial = null;
    function* tryMove(move) {
      if (move.status!=='APPLIED') return move;
      if (index===end) return {status:'APPLIED',plan:[move]};
      const rest = yield* prove(index+1,end,move.position,required);
      return rest.status==='APPLIED' ? {...rest,plan:[move,...rest.plan]} : rest;
    }
    if (choice?.status==='APPLIED') {
      const conflict = choice.records.find(n=>fixed.has(n.id) && fixed.get(n.id)!==n.finger);
      if (conflict) return {status:'REJECTED',reasons:[{id:conflict.id,code:'STRUCTURE_CONFLICT',
        structureId:choice.evidence.structureId,requiredFinger:conflict.finger}]};
      return yield* tryMove(choice);
    }
    const lockConflict = layer.find(n=>fixed.has(n.id) && fixed.get(n.id)!=null &&
      (blocked.has(n.id) || (n.lock!=null && n.lock!==fixed.get(n.id))));
    if (lockConflict) return {status:'REJECTED',reasons:[{id:lockConflict.id,
      code:blocked.get(lockConflict.id)??'LOCK_CONFLICT',lockedFinger:lockConflict.lock}]};
    for (const records of placements(layer,held,blocked,fixed,true)) {
      const move = yield* inspect(state,records,held,layer,true);
      const result = yield* tryMove({...move,decisions:choice?.decisions});
      if (result.status==='BUDGET') return result;
      if (result.status==='APPLIED') {
        if (!preserveCoverage || result.plan.every(step=>step.records.every(n=>n.finger!=null))) return result;
        bestPartial??=result;
        continue;
      }
      if (result.status==='UNRESOLVED') unresolved ??= result;
      else if (failures.length<12) failures.push(...(result.reasons??[]).slice(0,12-failures.length));
    }
    return bestPartial??unresolved??{status:'REJECTED',reasons:failures.length?failures:[{at:String(layer[0].start),
      code:'ACTIVE_CONTACT_CONFLICT',required:[...fixed],held:held.map(n=>({id:n.id,finger:n.finger,key:n.key}))}]};
  }

  function addRequirement(requirements, ids, fingers) {
    const required = new Map(requirements);
    for (const [offset,finger] of fingers.entries()) {
      const id = ids[offset], index = layerById.get(id);
      const layer = new Map(required.get(index));
      if (layer.has(id) && layer.get(id)!==finger) return {conflict:id};
      layer.set(id,finger);
      required.set(index,layer);
    }
    return {required};
  }

  const empty = {attempts:[],plan:[],commitments:new Map(),marks:new Map()};
  function* choose(index,state,held) {
    if (!starts.has(index) && !state.plan.length && !structures.chords.get(layers[index][0].id)?.length) return empty;
    let commitments = state.commitments;
    let plan = state.plan;
    let marks = state.arpEvidence;
    const attempts = [];
    for (const segment of starts.get(index)??[]) {
      if (segment.kind==='arpeggio' && segment.ids.some(id=>marks.get(id)?.kind==='broken-chord')) continue;
      const candidates = segment.kind==='broken-chord' ? [...segment.candidates,...structures.arps
        .filter(a=>!a.continuous && a.ids[0]===segment.ids[0] && a.ids.every((id,i)=>segment.ids[i]===id))
        .flatMap(a=>a.candidates.map(c=>({...c,rank:c.rank+100,kind:'arpeggio'})))] : segment.candidates;
      for (const candidate of [...candidates].sort((a,b)=>a.rank-b.rank)) {
        const ids = segment.ids.slice(candidate.offset,candidate.offset+candidate.fingers.length);
        const {required,conflict} = addRequirement(commitments,ids,candidate.fingers);
        const result = conflict ? {status:'REJECTED',reasons:[{id:conflict,code:'STRUCTURE_CONFLICT'}]} :
          yield* prove(index,Math.max(...required.keys()),state,required);
        attempts.push(decision(segment.id,candidate,result));
        if (result.status==='BUDGET') return {budget:true,attempts};
        if (result.status==='UNRESOLVED') {
          if (preserveCoverage) continue;
          // Keep the segment visible as unresolved, including its later notes.
          const omission = addRequirement(commitments,ids,ids.map(()=>null));
          if (omission.required) {
            const withheld = yield* prove(index,Math.max(...omission.required.keys()),state,omission.required);
            if (withheld.status==='BUDGET') return {budget:true,attempts};
            if (withheld.status==='APPLIED') {
              plan = withheld.plan;
              commitments = omission.required;
              marks = new Map(marks);
              for (const id of ids) marks.set(id,{reasonCode:result.reasons[0]?.code??'UNKNOWN_GEOMETRY'});
            } else return {unresolved:true,attempts};
          } else return {unresolved:true,attempts};
          break;
        }
        if (result.status==='APPLIED') {
          plan = result.plan;
          commitments = required;
          marks = new Map(marks);
          for (const id of ids) marks.set(id,{kind:candidate.kind??segment.kind,rank:candidate.rank,
            provenance:candidate.provenance,structureId:segment.id,variant:candidate.variant});
          break;
        }
      }
    }
    const move = plan[0]??(yield* chord(index,state,held));
    if (move?.status==='BUDGET') return {budget:true,attempts:[...attempts,...move.decisions]};
    const records = move?.status==='APPLIED' ? move.records : null;
    if (move?.status==='UNRESOLVED') {
      // Hold open the diagnostic distinction between uncertainty and a refutation.
      return {records:layers[index].map(n=>({...n,finger:null,reason:move.reasons[0]?.code})),
        attempts:[...attempts,...move.decisions],plan:[],commitments:new Map(),marks:new Map()};
    }
    return {records,move:records?move:null,attempts:[...attempts,...(move?.decisions??[])],
      plan:plan.slice(1),commitments:new Map([...commitments].filter(([at])=>at>index)),marks};
  };
  choose.ownsLayer = index=>starts.has(index)||structures.chords.has(layers[index][0].id);
  choose.libraryVariants = function* (subject,index,state) {
    const layer=layers[index], held=state.active.filter(n=>n.end.cmp(layer[0].start)>0);
    const segment=(starts.get(index)??[]).find(s=>s.id===subject.structureId);
    const variants=segment?.candidates??structures.chords.get(layer[0].id)??[];
    const choices=[];
    for (const candidate of variants) {
      if ((candidate.variant??candidate.provenance.rowId)===subject.candidateId) continue;
      const ids=segment?.ids.slice(candidate.offset,candidate.offset+candidate.fingers.length);
      const required=ids&&addRequirement(state.commitments,ids,candidate.fingers).required;
      if (ids&&!required) continue;
      const result=required ? yield* prove(index,Math.max(...required.keys()),state,required)
        : yield* attempt(candidate.fingers,layer,state,held);
      if (result.status==='BUDGET') return null;
      if (result.status!=='APPLIED') continue;
      const row=decision(subject.structureId,candidate,result);
      const evidence={kind:row.kind,rank:row.rank,provenance:row.provenance,
        structureId:row.structureId,variant:row.candidateId};
      const marks=new Map(state.arpEvidence);
      for (const id of ids??[]) marks.set(id,evidence);
      choices.push({plan:result.plan??[{...result,evidence}],decision:row,marks});
    }
    return choices;
  };
  choose.competingCoverages = function* (index,state,selected) {
    if(state.plan.length||state.commitments.size) return [];
    const simultaneous=starts.get(index)??[];
    if(simultaneous.length<2||!selected) return [];
    const alternatives=[];
    for(const segment of simultaneous) {
      if(segment.id===selected.structureId) continue;
      for(const candidate of segment.candidates) {
        const ids=segment.ids.slice(candidate.offset,candidate.offset+candidate.fingers.length);
        const {required}=addRequirement(state.commitments,ids,candidate.fingers);
        if(!required) continue;
        const result=yield* prove(index,Math.max(...required.keys()),state,required);
        if(result.status==='BUDGET') return null;
        if(result.status!=='APPLIED'||result.plan.some(step=>step.records.some(n=>n.finger==null))) continue;
        const row=decision(segment.id,candidate,result);
        const marks=new Map(state.arpEvidence);
        for(const id of ids) marks.set(id,{kind:row.kind,rank:row.rank,provenance:row.provenance,
          structureId:row.structureId,variant:row.candidateId});
        alternatives.push({records:result.plan[0].records,move:result.plan[0],plan:result.plan.slice(1),marks,
          commitments:new Map([...required].filter(([at])=>at>index)),attempts:[row],
          fpaDeferred:true,context:{outcome:'LIBRARY_COVERAGE_CONFLICT',primary:selected.structureId,other:segment.id}});
        break;
      }
    }
    return alternatives;
  };
  return choose;
}
