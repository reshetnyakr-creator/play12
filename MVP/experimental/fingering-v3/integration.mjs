import {globalPositionMap} from './global-position-map.mjs';
import {lookupInterval} from '../fingering-v2/libraries.mjs';
import {assessPose, isFinger} from '../fingering-v2/model.mjs';

export const integrated = options => ['B', 'C', 'D'].includes(options.experimentalMode);

function mapPosition(id, graph, attackIds, layers, profile) {
  const events = layers.flat().filter(note => attackIds.has(note.id));
  const reference = graph.positions.find(p => p.id === id);
  const heat = {};
  for (const note of events) heat[note.key] = (heat[note.key] ?? 0) + 1;
  return {id, hand: graph.hand, attackIds: events.map(n => n.id),
    pitches: [...new Set(events.map(n => n.key))].sort((a,b) => a-b), heat,
    center: null, referenceKey: reference?.referenceKey ?? null,
    status: 'UNKNOWN', basis: 'PROVISIONAL_POSITION_ROUTE',
    profileVersion: profile.version ?? null};
}

function project(basis, segments, graph, layers, profile, tag) {
  const byId = new Map(), membership = new Map();
  for (const segment of segments) {
    const id = segment.positionId ?? `UNRESOLVED:${graph.hand}:${segment.startLayer}`;
    if (!membership.has(id)) membership.set(id, new Set());
    for (const n of segment.attackIds) membership.get(id).add(n);
  }
  const positions = [...membership].map(([id, ids]) => mapPosition(id, graph, ids, layers, profile));
  for (const position of positions) for (const id of position.attackIds) byId.set(id,position);
  return {...basis, id:`${basis.id}:${tag}`, bias:tag, pm:{positions,byId},segments};
}

export function preparePosition(contacts, options) {
  if (!integrated(options) || !options.globalPM && options.globalPM !== undefined) return null;
  return globalPositionMap(contacts, contacts[0].hand, options.handProfile,
    {recognize:options.exactPR !== false && options.experimentalMode !== 'B',
     synchronize:options.exactPR !== false && options.experimentalMode === 'D' && options.synchronizePR !== false});
}

export function positionRoutes(stage, graph, options) {
  if (!graph) return stage.maps;
  const basis = stage.globalBasis ?? stage.maps[0];
  const primary = project(basis, graph.primary, graph, stage.layers, options.handProfile, 'global');
  const alternatives = graph.alternativeRoutes.filter(route =>
    route.segments.map(s=>[s.positionId,s.startLayer]).toString() !== graph.primary.map(s=>[s.positionId,s.startLayer]).toString());
  return [primary,...alternatives.map((route,i) => project(basis,route.segments,graph,stage.layers,options.handProfile,'alternative'+i)),
    ...stage.maps];
}

function specialistPlans(brick) {
  const {notes,type}=brick;
  const fingers=[1,2,3,4,5];
  if(type==='MS18'||type==='MS01')return fingers.map(f=>notes.map(()=>f));
  if(['MS02','MS03','MS04'].includes(type)) {
    const direction=notes[0].hand==='R'?1:-1;
    return fingers.map(seed=>notes.reduce((out,n,i)=>[
      ...out,i?out.at(-1)+direction*Math.sign(n.key-notes[i-1].key):seed
    ],[])).filter(sequence=>sequence.every(isFinger));
  }
  if(type==='MS08') {
    const keys=[...new Set(notes.map(n=>n.key))];
    if(keys.length===2)return fingers.flatMap(a=>fingers.filter(b=>a!==b&&
      (Math.abs(keys[1]-keys[0])>2||b-a===Math.sign(keys[1]-keys[0])*(notes[0].hand==='R'?1:-1)))
      .map(b=>notes.map(n=>n.key===keys[0]?a:b)));
  }
  return [];
}

export function preflight(map, profile, blocked) {
  const lookups = [];
  const bricks = map.bricks.map(brick => {
    const notes = brick.notes;
    let templates = brick.templates;
    const library = ['MS05','MS06'].includes(brick.type) ? 'CHORD' :
      brick.type === 'MS07' ? 'ARPEGGIO' : 'INTERVAL';
    let intervalRows = [];
    if (library === 'INTERVAL' && notes.length === 2 && notes[0].key !== notes[1].key) {
      const byPitch = [...notes].sort((a,b)=>a.key-b.key);
      const mode = ['MS13','MS14'].includes(brick.type) ? 'static' :
        notes[0].key < notes[1].key ? 'up' : 'down';
      intervalRows = lookupInterval(notes[0].hand, byPitch[0].key, byPitch[1].key, mode);
    }
    const checks = templates.map(template => {
      const assigned = notes.map((n,i)=>({...n,finger:template.fingers[i]}));
      let reason = assigned.some(n=>!isFinger(n.finger)||blocked.has(n.id)||n.lock!=null&&n.lock!==n.finger) ?
        'TEMPLATE_CONTACT_OR_LOCK_CONFLICT' : null;
      if (!reason) for (const n of assigned) {
        const pose = assessPose(n.hand,assigned.filter(x=>x.start.cmp(n.start)<=0&&x.end.cmp(n.start)>0),profile);
        if (pose.reason) {reason=pose.reason;break;}
      }
      return {id:template.id, rank:template.rank, provenance:template.provenance, fingers:template.fingers,
        outcome: reason ? 'FAIL' : 'UNKNOWN', reason:reason??'NEEDS_NEIGHBOR_DFR_TR'};
    });
    lookups.push({brickId:brick.id,ms:brick.type,hand:notes[0].hand,orderedKeys:notes.map(n=>n.key),
      attackIds:brick.attackIds,library, checks, intervalRows, computationalFallback:'AVAILABLE_WHEN_CONTEXT_REQUIRES',
      entry:notes[0].id,exit:notes.at(-1).id});
    const plans=specialistPlans(brick).map(fingers=>({
      id:brick.id+':specialist:'+fingers.join(''),fingers,
      status:notes.some((n,i)=>blocked.has(n.id)||n.lock!=null&&n.lock!==fingers[i])?
        'FAIL':'PENDING_CONTEXT'
    }));
    lookups.at(-1).specialistPlans=plans;
    templates=templates.filter((_,i)=>checks[i].outcome!=='FAIL');
    const edge=notes.some(n=>map.segments?.some(s=>s.attackIds.at(0)===n.id||s.attackIds.at(-1)===n.id));
    return {...brick,templates,preparedPlans:plans.filter(p=>p.status!=='FAIL'), ...(brick.type==='MS18'&&edge&&{positionBoundaryRole:'POTENTIAL_TRANSITION'})};
  });
  return {map:{...map,bricks},lookups};
}

// A single component per repeated attack, including overlap between occurrences.
export function exactComponents(patterns, layers) {
  const parents=new Map();
  const root=id=>{
    if(!parents.has(id))parents.set(id,id);
    let at=id;
    while(parents.get(at)!==at)at=parents.get(at);
    while(at!==id){const next=parents.get(id);parents.set(id,at);id=next;}
    return at;
  };
  for (const pattern of patterns) for (let k=0;k<pattern.attacks;k++) {
    const ids=pattern.occurrences.map(o=>o.attackIds[k]);
    for(const id of ids.slice(1))parents.set(root(id),root(ids[0]));
  }
  const links=new Map(),last=new Map();
  layers.forEach((layer,i)=>layer.forEach(n=>{
    if(!parents.has(n.id))return;
    const key='PR:'+root(n.id);
    last.set(key,i);links.set(n.id,[{key,slot:0,delta:0}]);
  }));
  return {patterns:new Map(),domains:new Map(),links,last,status:'EXACT_PR'};
}

export function compareOccurrences(patterns, assignments, decisions, hand) {
  return patterns.map(p=>{
    const signatures=p.occurrences.map(o=>o.attackIds.map(id=>assignments[id]??null));
    const unresolved=signatures.some(s=>s.includes(null));
    const matched=!unresolved&&signatures.every(s=>s.every((f,k)=>f===signatures[0][k]));
    return {patternId:p.id,hand,signatures,status:unresolved?'UNRESOLVED':matched?'MATCHED':'DIFFERENT',
      trajectoryStatus:'NOT_CERTIFIED_BY_IDENTICAL_ASSIGNMENTS',
      occurrenceDecisions:p.occurrences.map(o=>o.attackIds.map(id=>decisions[id].decisionId))};
  });
}
