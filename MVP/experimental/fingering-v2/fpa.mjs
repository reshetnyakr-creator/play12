import {makeHandState,reachability} from './dfr.mjs';

const sortEntries=values=>[...(values??[])].sort(([a],[b])=>String(a).localeCompare(String(b)));
const contact=n=>[n.id,n.key,n.finger,n.owner??n.finger,String(n.end)];
const key=JSON.stringify;

export function fpaStateKey(state) {
  return key([state.event,state.phase,String(state.at),state.hand,state.profileVersion,state.tempo,
    (state.active??[]).map(contact).sort(),(state.shape??[]).map(contact).sort(),
    state.last&&contact(state.last),state.group,state.effect,
    sortEntries(state.patterns),sortEntries(state.commitments),
    (state.plan??[]).map(move=>[move.records.map(contact),move.motion?.selected?.variant??move.motion?.selected?.TR]),
    sortEntries(state.arpEvidence).map(([id,e])=>[id,e.variant??e.reasonCode]),
    state.openStructures,state.requirements,state.comparisonLabel]);
}

export function mergeVariants(rows,fingerprint=fpaStateKey) {
  const kept=new Map();
  for(const row of rows) {
    const id=fingerprint(row);
    const existing=kept.get(id);
    if(existing){
      existing.origins=[...new Set([...existing.origins,...(row.origins??[])])].sort();
    } else kept.set(id,{...row,origins:[...(row.origins??[])]});
  }
  return [...kept.values()];
}

export function ready(state,{finger,key:target,action='ATTACK',event,at=state.at,deadline=at,phase='ATTACK'},profile) {
  const hand=state.hand??state.last?.hand;
  const current=makeHandState({hand,at,shape:state.shape,active:state.active,profile,last:state.last});
  const occupancy=current.fingers.find(row=>row.finger===finger);
  const held=current.held.find(n=>n.key===target&&n.finger===finger);
  const dfr=action==='CONTINUE_HOLD'&&held?null:reachability(current,finger,target,{target:event});
  const established=state.preparationEvidence?.find(fact=>fact.finger===finger&&fact.key===target&&
    fact.action===action&&fact.event===event&&fact.phase===phase&&fact.at.cmp(at)<=0&&deadline.cmp(at)>=0);
  const blocking=dfr?.reason==='ACTIVE_CONTACT'&&dfr.source==='MUSICAL_OBLIGATION';
  const status=blocking||deadline.cmp(at)<0?'NOT_READY':held&&action==='CONTINUE_HOLD'||established?'READY':
    dfr?.requiresTransition||dfr?.zone==='OUT_OF_RANGE'?'NOT_READY':'UNKNOWN';
  return {event,phase,action,finger,key:target,atQ:String(at),deadlineQ:String(deadline),status,occupancy:occupancy.status,
    zone:dfr?.zone??null,preparation:status==='READY'?'SATISFIED':blocking?'RELEASE_REQUIRED':dfr?.action??'UNRESOLVED',
    methods:status==='READY'?[]:blocking?['RELEASE_WHEN_PERMITTED']:['ADAPTATION','CHANGE_CONFIGURATION','TRANSITION'],
    forecast:status==='READY'?'READY':deadline.cmp(at)<0?'NOT_READY':'UNKNOWN',evidence:dfr,
    open:status==='UNKNOWN'?['ACTUAL_FINGER_PREPARATION','TRAJECTORY_OR_TIMING']:[]};
}

export function preparationRequirements(transition,targets,index) {
  return targets.map(note=>({origin:transition,action:'ATTACK',event:note.id,finger:note.finger,
    key:note.key,phase:'ATTACK',deadline:note.start,before:index,methods:['RETAIN','ADAPT','TRANSFER']}));
}

export function checkPreparation(requirements,history) {
  const facts=requirements.map(req=>history.find(step=>step.index<req.before&&step.at.cmp(req.deadline)<=0&&
    !step.dependsOn?.includes(req.origin)&&step.event===req.event&&step.action===req.action&&
    step.finger===req.finger&&step.key===req.key&&step.status==='READY'));
  const conflict=requirements.some((req,i)=>facts[i]&&requirements.slice(i+1).some((other,j)=>
    facts[i+j+1]&&facts[i].index===facts[i+j+1].index&&
    (req.finger===other.finger&&req.key!==other.key||req.key===other.key&&req.finger!==other.finger)));
  return {status:conflict?'FAIL':facts.every(Boolean)?'PASS':'UNKNOWN',facts};
}

export function verification(domain,status,source,code=null) {
  return {domain,status,source,code};
}

export function rejectionEvidence(code) {
  if(code==='BEGINNER_OCTAVE_FINGERING_VIOLATION'||code==='BEGINNER_EXCLUDED')
    return verification('PEDAGOGICAL','FAIL','BEGINNER',code);
  if(code==='UNKNOWN_TIME') return verification('TIMING','UNKNOWN','SCORE_TIME',code);
  if(code==='UNKNOWN_GEOMETRY') return verification('PHYSICAL','UNKNOWN','HAND_PROFILE',code);
  if(code==='HAND_LIMIT') return verification('PHYSICAL','FAIL','HAND_PROFILE',code);
  if(code==='ACTIVE_CONTACT_CONFLICT') return verification('MUSICAL','FAIL','CANONICAL_CONTACTS',code);
  if(code==='FE10_CONFLICT'||code==='LOCK_CONFLICT'||code==='INVALID_INPUT')
    return verification('MUSICAL','FAIL',code==='FE10_CONFLICT'?'FE10':code==='LOCK_CONFLICT'?'MANUAL_LOCK':'SOURCE',code);
  if(code==='SEARCH_BUDGET'||code==='UPSTREAM_UNRESOLVED')
    return verification('SEARCH','NOT_EVALUATED','BEAM',code);
  return verification('TRANSITION','UNKNOWN','SEARCH_CANDIDATE',code);
}

export function transitionContract(tr,{ready:prepared=[],requirements=[],simpler='UNKNOWN',window=null}={}) {
  const preconditions=[verification('PHYSICAL',tr?.applicability??'NOT_EVALUATED','TRANSITION_MODEL'),
    verification('PEDAGOGICAL','PASS','BEGINNER')];
  const set=(status,code)=>Object.assign(preconditions[1],{status,code});
  const family=tr?.TR;
  if(family==='TR04') set('FAIL','BEGINNER_EXCLUDED');
  if(family==='TR06') {
    Object.assign(preconditions[0],{status:'NOT_EVALUATED',code:'TR06_DEFERRED'});
    set('NOT_EVALUATED','TR06_NOT_EXECUTED');
  }
  if(family==='TR03'&&tr.policyComparison==='REQUIRED')
    set(simpler==='PASS'?'FAIL':simpler==='FAIL'?'PASS':'UNKNOWN',
      simpler==='PASS'?'SIMPLER_ROUTE_WITNESSED':'EXCLUSIVITY_REQUIRES_CONTINUATION');
  if(family==='TR05'&&!(tr.evidence?.prepares&&tr.evidence?.simplifies))
    set('UNKNOWN','TR05_PREPARATION_NOT_ESTABLISHED');
  return {family,action:tr?.variant??family??'DIRECT',window,preconditions,requirements,ready:prepared,
    effect:family==='TR06'?'TRANSFER_CONTACT_OWNER':family==='TR05'?'NEW_ATTACK':family??'DIRECT',
    attack:family!=='TR06',postcondition:verification('PHYSICAL',tr?'NOT_EVALUATED':'PASS','PLAY_FORWARD')};
}

export function compareFpa(left,right) {
  const scopeSame=key(left.scope)===key(right.scope);
  const differences=[],known=new Set();
  const matched=new Map(right.facts.map(fact=>[fact.id,fact]));
  let unresolved=false;
  for(const fact of left.facts) {
    const peer=matched.get(fact.id);
    if(known.has(fact.id)) continue;
    known.add(fact.id);
    if(fact.value==null||peer?.value==null){unresolved=true;continue;}
    differences.push({id:fact.id,criteria:[...new Set([...fact.criteria,...peer.criteria])].sort(),
      direction:Math.sign(peer.value-fact.value)});
  }
  unresolved||=right.facts.some(fact=>!known.has(fact.id));
  const directions=new Set(differences.map(fact=>fact.direction).filter(Boolean));
  const incomplete=!left.complete||!right.complete;
  const direction=directions.size===1?[...directions][0]:0;
  const status=!scopeSame||directions.size>1||incomplete?'INCOMPARABLE':direction?
    (unresolved||left.open||right.open?'PROVISIONAL_PREFERENCE':'CONFIRMED_PREFERENCE'):
    !unresolved&&!left.open&&!right.open&&differences.length?'COMPARABLE':'INCOMPARABLE';
  return {status,direction:status==='INCOMPARABLE'?0:direction,
    reason:!scopeSame?'DIFFERENT_HORIZON':incomplete?'SEARCH_INCOMPLETE':directions.size>1?'K_CONFLICT':
      unresolved||left.open||right.open?'OPEN_EVIDENCE':null,differences};
}

export function decideFpa(routes) {
  const admissible=routes.filter(row=>!row.checks?.some(check=>check.status==='FAIL'));
  const frontier=admissible.filter(row=>!admissible.some(peer=>peer!==row&&compareFpa(peer,row).direction===1));
  // A mixed-evidence cycle has no lawful winner.
  const eligible=frontier.length?frontier:admissible;
  const ordered=[...eligible].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const winner=ordered.find(row=>admissible.every(peer=>peer===row||compareFpa(row,peer).direction===1));
  if(winner&&admissible.length>1) {
    const comparisons=admissible.filter(peer=>peer!==winner).map(peer=>compareFpa(winner,peer));
    return {selected:winner.id,reason:comparisons.some(row=>row.status==='PROVISIONAL_PREFERENCE')?
      'PROVISIONAL_PREFERENCE':'CONFIRMED_PREFERENCE',alternatives:admissible.filter(row=>row!==winner).map(row=>row.id),comparisons};
  }
  const policies=ordered.filter(row=>row.library?.status==='PASS'&&row.library.primary&&row.complete);
  const sameCoverage=policies.every(row=>row.library.coverage===policies[0]?.library.coverage);
  const primaryOpen=admissible.some(row=>row.library?.primary&&row.library.status!=='PASS');
  const policy=policies.length&&sameCoverage&&!primaryOpen?policies[0]:null;
  const chosen=policy??ordered[0];
  return {selected:chosen?.id??null,reason:policy?'DEFAULT_BY_POLICY':'TECHNICAL_FALLBACK',
    rule:policy?'FE19_CONTEXTUAL_LIBRARY_PRIORITY':null,alternatives:ordered.filter(row=>row!==chosen).map(row=>row.id),
    openPrimary:primaryOpen,complete:admissible.length>0&&admissible.every(route=>route.complete)};
}

// An independently enumerable finite window. Yielded frontiers are resumable
// and unfinished comparisons are never used to infer physical or policy failure.
export function createFpaWindow(initial,expand,isDone) {
  const queued=[...initial], done=[];
  let checked=0;
  return {step(allowance) {
    if(!Number.isSafeInteger(allowance)||allowance<1) throw Error('Invalid FPA window allowance');
    while(queued.length&&allowance--) {
      const state=queued.shift();
      checked++;
      if(isDone(state)) done.push(state);
      else queued.push(...expand(state));
    }
    return {status:queued.length?'INCOMPLETE':'COMPLETE',checked,queued:queued.length,
      paths:[...done].sort((a,b)=>String(a.id).localeCompare(String(b.id)))};
  }};
}
