import {intervalPair} from './libraries.mjs';
import {assessPose, evaluateTransition} from './model.mjs';
import {layersFor, patternsFor, structuresFor} from './structures.mjs';

const fingers = [1,2,3,4,5];
const compareCost = (a,b) => {
  for (let i=0;i<a.length;i++) if (a[i]!==b[i]) return a[i]-b[i];
  return 0;
};

function* placements(layer, held, blocked) {
  const available = fingers.filter(f=>!held.some(c=>c.finger===f));
  function* visit(index, used, picked) {
    if (index===layer.length) { yield picked; return; }
    const note = layer[index];
    const occupied = held.some(c=>c.key===note.key) || picked.some(c=>c.key===note.key && c.finger!=null);
    if (!blocked.has(note.id) && !occupied) for (const finger of available) {
      if (!used.includes(finger) && (note.lock==null || note.lock===finger) &&
          !layer.slice(index+1).some(later=>later.lock===finger && !blocked.has(later.id))) {
        yield* visit(index+1,[...used,finger],[...picked,{...note,finger}]);
      }
    }
    yield* visit(index+1,used,[...picked,{...note,finger:null,reason:blocked.get(note.id) ??
      (note.lock!=null?'LOCK_CONFLICT':occupied||available.every(f=>used.includes(f))?'ACTIVE_CONTACT_CONFLICT':null)}]);
  }
  yield* visit(0,[],[]);
}

function positionAndTransition(state, picked, held, layer, hand, options) {
  const pose = [...held,...picked];
  const change = picked.some(note=>state.shape.some(c=>c.finger===note.finger && c.key!==note.key ||
    c.key===note.key && c.finger!==note.finger));
  const shape = [...(change ? held : state.shape),...picked].filter((c,i,all)=>
    all.findIndex(x=>x.key===c.key && x.finger===c.finger)===i);
  const reach = options.handProfile?.reach?.({hand,shape});
  const old = state.last;
  if (!old || !picked.length) return {shape,reach,change:false,transitions:[],unknown:0};
  const next = picked[0];
  const crossing = (next.key-old.key)*(next.finger-old.finger)*(hand==='L'?-1:1)<0;
  if (!change && !crossing) return {shape,reach,change,transitions:[],unknown:0};
  const origin = held.some(c=>c.id===old.id) ? old.start : old.end;
  const time = {quarters:String(layer[0].start.sub(origin)),seconds:options.secondsBetween?.(origin,layer[0].start)};
  const transitions = evaluateTransition({contact:old,reach:state.reach},
    {contact:next,reach,change},held,time,{assessTransition:options.handProfile?.assessTransition,
      skills:options.skillProfile});
  const viable = transitions.filter(t=>t.applicability==='PASS' ||
    (t.applicability==='UNKNOWN' && options.mode!=='strict'));
  if (!viable.length) return {reason:transitions.some(t=>t.reasons.includes('UNKNOWN_TIME'))?'UNKNOWN_TIME':'NO_FEASIBLE_PATH'};
  const pass = viable.some(t=>t.applicability==='PASS');
  const preferred = options.preferenceProfile?.preferredSkills??[];
  const eligible = viable.filter(t=>t.applicability===(pass?'PASS':'UNKNOWN'));
  // Keep ties as alternatives. A neutral ID only serializes a tied display choice.
  const selected = eligible.find(t=>preferred.includes(t.TR)) ?? eligible[0];
  return {shape,reach,change,transitions,selected,unknown:pass?0:1};
}

function localEvidence(state, notes, picked, held, structures) {
  const chord = structures.chords.get(notes[0].id)?.find(candidate =>
    picked.length===notes.length && candidate.fingers.every((f,i)=>f===picked[i].finger));
  const context = [...held];
  if (!context.length && state.last) context.push(state.last);
  const activeArps = structures.suggestions.size ? new Set(state.activeArps) : state.activeArps;
  for (const note of notes) for (const c of structures.suggestions.get(note.id)??[]) {
    const actual = picked.find(p=>p.id===note.id)?.finger;
    if (c.first && c.finger===actual) activeArps.add(c.variant);
    if (c.finger!==actual) activeArps.delete(c.variant);
  }
  const evidence = picked.map((note,index)=>{
    if (chord) return {kind:'chord',rank:chord.rank,provenance:chord.provenance,structureId:'chord:'+notes[0].id};
    const arp = structures.suggestions.get(note.id)?.filter(c=>activeArps.has(c.variant)).sort((a,b)=>a.rank-b.rank)[0];
    if (arp) return {kind:'arpeggio',rank:arp.rank,provenance:arp.provenance,structureId:arp.id,variant:arp.variant};
    const prior = picked[index-1]??context[0];
    if (!prior || prior.key===note.key) return {kind:'calculated',rank:0};
    const ascending = prior.key<note.key;
    const [low,high] = ascending ? [prior,note] : [note,prior];
    const mode = context.includes(prior) && !held.includes(prior) ? (ascending?'up':'down') : 'static';
    const candidate = intervalPair(note.hand,low.key,high.key,mode,low.finger,high.finger);
    return candidate ? {kind:'interval',rank:candidate.P97cost??0,provenance:candidate.provenance}
      : {kind:'calculated',rank:0};
  });
  for (const note of notes) for (const c of structures.suggestions.get(note.id)??[])
    if (c.last) activeArps.delete(c.variant);
  return {evidence, activeArps, libraryMiss:evidence.filter(e=>e.kind==='calculated').length,
    libraryRank:evidence.reduce((sum,e)=>sum+e.rank,0)};
}

export function searchHand(contacts, blocked, options) {
  const layers = layersFor(contacts);
  const structures = structuresFor(layers);
  const patterns = patternsFor(layers);
  const width = options.beamWidth ?? 32;
  if (!Number.isInteger(width) || width<1) throw Error('Invalid beam width');
  const limit = options.maxStates ?? 1_000_000;
  if (!Number.isInteger(limit) || limit<1) throw Error('Invalid state budget');
  let beam = [{cost:[0,0,0,0,0,0,0,0],active:[],shape:[],patterns:new Map(),activeArps:new Set(),group:0}];
  let visited=0, pruned=0, peak=1, truncatedAt=null, index=0;
  for (;index<layers.length;index++) {
    const layer = layers[index];
    const pattern = patterns.get(index);
    const next = [];
    const diagnostics = new Set();
    budget: for (const state of beam) {
      const held = state.active.filter(n=>n.end.cmp(layer[0].start)>0);
      for (const records of placements(layer,held,blocked)) {
        if (visited>=limit) {truncatedAt=index;break budget;}
        visited++;
        const picked = records.filter(n=>n.finger!=null);
        const physical = picked.length ? assessPose(layer[0].hand,[...held,...picked],options.handProfile) : {};
        const failure = physical.reason ?? (physical.unknown && options.mode==='strict' ? 'UNKNOWN_GEOMETRY' : null);
        if (failure) {diagnostics.add(failure);continue;}
        const motion = positionAndTransition(state,picked,held,layer,layer[0].hand,options);
        if (motion.reason) {diagnostics.add(motion.reason);continue;}
        const {evidence,activeArps,libraryMiss,libraryRank} = localEvidence(state,layer,picked,held,structures);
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
        const cost = [records.filter(n=>n.finger==null && n.lock!=null).length,records.length-picked.length,
          Number(different),physical.discomfort??0,motion.unknown,Number(motion.change),libraryMiss,libraryRank]
          .map((value,i)=>value+state.cost[i]);
        next.push({cost,active:[...held,...picked],shape:motion.shape,reach:motion.reach,
          last:picked.at(-1)??state.last,patterns:registeredPatterns,activeArps,group,prev:state,
          records,picked,evidence,motion,physical,pattern,different});
      }
    }
    if (!next.length || truncatedAt!=null) break;
    next.sort((a,b)=>compareCost(a.cost,b.cost));
    peak=Math.max(peak,next.length);
    // Exact dominance for equivalent future states avoids repeatedly retaining
    // histories that differ only in completed notes and their output metadata.
    let distinct = next;
    if (!options.exhaustive) {
      const seen = new Set();
      distinct = next.filter(state=>{
        const key = JSON.stringify([state.active.map(c=>[c.id,c.finger]),state.shape.map(c=>[c.key,c.finger]),
          state.last?.id,state.last?.finger,[...state.patterns],[...state.activeArps]]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      pruned += Math.max(0,distinct.length-width);
      distinct = distinct.slice(0,width);
    }
    for (const state of distinct) state.diagnostics = diagnostics;
    beam = distinct;
  }
  const route=[];
  for (let s=beam[0];s.prev;s=s.prev) route.push(s);
  route.reverse();
  const results=[],transitions=[],patternExceptions=[], patternOccurrences=[];
  for (const state of route) {
    const groupId = contacts[0].hand+':'+(state.group+1);
    const diagnostic = ['HAND_LIMIT','ACTIVE_CONTACT_CONFLICT','UNKNOWN_GEOMETRY','UNKNOWN_TIME']
      .find(code=>state.diagnostics.has(code));
    let i=0;
    for (const note of state.records) results.push({contact:note,finger:note.finger, groupId:note.finger==null?null:groupId,
      reasonCode:note.finger==null ? note.reason??(state.active.length===5?'ACTIVE_CONTACT_CONFLICT':diagnostic??'NO_FEASIBLE_PATH') : null,
      confidence:note.finger==null ? null : state.physical.unknown||state.motion.unknown?'UNKNOWN':'MODEL_PASS',
      evidence:note.finger==null ? null : state.evidence[i++]});
    if (state.motion.selected) transitions.push({at:String(state.records[0].start),groupId,
      from:state.prev.last.id,to:state.picked[0].id,selected:state.motion.selected,alternatives:state.motion.transitions});
    if (state.pattern) patternOccurrences.push({at:state.records[0].id,key:state.pattern.key,phase:state.pattern.phase,
      occurrence:state.pattern.occurrence,entry:state.pattern.entry,exit:state.pattern.exit,signature:state.records.map(n=>n.finger??0).join('')});
    if (state.different) patternExceptions.push({at:state.records[0].id,reason:state.records.some(n=>n.lock!=null)?'MANUAL_OR_CONTEXT_CONFLICT':'SHARED_PATH_NOT_RETAINED'});
  }
  for (const layer of layers.slice(index)) for (const note of layer) results.push({
    contact:note,finger:null,reasonCode:blocked.get(note.id)??'SEARCH_BUDGET'});
  return {results,groups:[...new Set(results.map(r=>r.groupId).filter(Boolean))],transitions,patternExceptions,patternOccurrences,
    structures:{chords:[...structures.chords].map(([id,c])=>({id,matches:c.length})),arpeggios:structures.arps},
    search:{visited,pruned,peak,truncatedAt}};
}
