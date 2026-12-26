import {crossLibrary, primaryBlack, primaryColors} from "./beginner-transitions.mjs";
import {buildSpecialExecution} from './special-execution.mjs';
import {compareTR01,describeTR01} from './tr01-comfort.mjs';
const basicFingers=[1,2,3,4,5];
const centralFinger=f=>f>=2&&f<=4;
const primaryEpsilon=1e-8;
const priorities=[['MS05'],['MS11'],['MS10'],['MS07'],['MS06'],['MS04'],
  ['MS02','MS03'],['MS08'],['MS09'],['MS01','MS12']];
const priority=type=>priorities.findIndex(row=>row.includes(type));
const compareTuple=(a,b)=>a.reduce((d,n,i)=>d||n-b[i],0);
const mod3=i=>(i%3+3)%3;
const compactReason=(code,data={})=>({code,...data});

function makePrimaryContext(ms, transitionReport, physical, rules) {
  const route=ms.routes[0];
  if(!route)throw Error('Main position route required');
  const transitionRoute=transitionReport.routes.find(r=>r.id===route.id);
  if(!transitionRoute)throw Error('Main transition route required');
  const bricks=[];
  for(const brick of route.bricks) for(let i=brick.start;i<=brick.end;i++)bricks[i]=brick;
  const groupNotes=ms.groups.map(g=>g.attacks.map(note=>({...note,brick:bricks[note.group]})));
  const notes=new Map(groupNotes.flat().map(n=>[n.id,n]));
  const groupActive=ms.groups.map((g,i)=>[...g.heldFrom.map(id=>notes.get(id)),...groupNotes[i]]);
  const affected=new Map([...notes.keys()].map(id=>[id,[]]));
  groupActive.forEach((ns,i)=>ns.forEach(n=>affected.get(n.id).push(i)));
  const byLine=new Map();
  for(const n of notes.values()){
    if(n.line==null)continue;
    if(!byLine.has(n.line))byLine.set(n.line,[]);
    byLine.get(n.line).push(n.id);
  }
  const neighbors=new Map();
  for(const seq of byLine.values()) seq.forEach((id,i)=>neighbors.set(id,[seq[i-1],seq[i+1]]));
  const byBoundary=new Map();
  for(const b of transitionRoute.boundaries)for(const n of [...b.outgoingAttacks,...b.incomingAttacks]){
    if(!byBoundary.has(n.id))byBoundary.set(n.id,[]);
    byBoundary.get(n.id).push(b);
  }
  return {hand:ms.hand,route,transitionRoute,physical,notes,bricks,groups:ms.groups,groupActive,affected,neighbors,byBoundary,rules,
    dynamicCenters:new Map(),arpInterfaces:[],
    assigned:new Map(),decisions:[],byStructure:new Map()};
}

function candidateElements(structure, ctx) {
  const nested=new Map();
  for(const id of structure.nested??[]){
    const ids=ctx.route.candidates[id].attackIds;
    ids.forEach(attack=>nested.set(attack,ids));
  }
  if(structure.type==='MS01')return [structure.attackIds.map(id=>ctx.notes.get(id))];
  const seen=new Set();
  return structure.attackIds.flatMap(id=>{
    if(seen.has(id))return [];
    const group=nested.get(id)??[id];
    group.forEach(n=>seen.add(n));
    return [group.map(n=>ctx.notes.get(n))];
  });
}

function octaveViolations(ctx,index,active,thumbPair=null,sounding=ctx.groupActive[index]) {
  if(!ctx.rules.octave)return [];
  const fingers=new Map(active.map(a=>[a.note.id,a.finger]));
  const probes=new Map();
  for(const note of sounding){
    if(!probes.has(note.pitch))probes.set(note.pitch,[]);
    probes.get(note.pitch).push(note);
  }
  const [low,high]=ctx.hand==='R'?[1,5]:[5,1];
  const reasons=[];
  for(const [key,bottom] of probes){
    const top=probes.get(key+12);
    if(!top)continue;
    const endpoints=[...bottom.map(n=>[n,[low]]),...top.map(n=>[n,[high]])];
    const inner=sounding.filter(n=>n.pitch>key&&n.pitch<key+12).map(n=>[n,thumbPair?.includes(n.pitch)?[1,2,3,4]:[2,3,4]]);
    for(const [n,expected] of [...endpoints,...inner]){
      const actual=fingers.get(n.id);
      if(actual!=null&&!expected.includes(actual))reasons.push(compactReason('BEGINNER_OCTAVE_REQUIRED',{
        rule:'§37',group:index,keys:[key,key+12],octaveAttacks:[...bottom,...top].map(n=>n.id),
        id:n.id,key:n.pitch,hand:ctx.hand,expected,actual
      }));
    }
  }
  return reasons;
}

function primaryPose(ctx,index,active,center=ctx.dynamicCenters.get(index)??ctx.bricks[index]?.c,{thumbPair=null,sounding=ctx.groupActive[index],time=ctx.groups[index].time,releaseWitness=null}={}) {
  if(center==null)return {ok:false,reasons:[compactReason('NO_POSITION_CENTER')]};
  const keyed=new Map();
  const used=new Map();
  const reasons=[];
  for(const {note,finger} of active){
    const prev=keyed.get(note.pitch), occupied=used.get(finger);
    if(occupied!==undefined&&occupied!==note.pitch&&
        !(finger===1&&thumbPair?.includes(occupied)&&thumbPair.includes(note.pitch)))
      reasons.push(compactReason('FINGER_BUSY',{finger,keys:[occupied,note.pitch]}));
    if((prev&&prev.finger!==finger) || (prev&&prev.note.time!==note.time))
      reasons.push(compactReason('KEY_ALREADY_HELD',{key:note.pitch,attackIds:[prev.note.id,note.id]}));
    keyed.set(note.pitch,{note,finger});
    used.set(finger,note.pitch);
  }
  if(reasons.length)return {ok:false,reasons};
  const octave=octaveViolations(ctx,index,active,thumbPair,sounding);
  if(octave.length)return {ok:false,reasons:octave};
  const pairs=[...keyed].sort((a,b)=>a[0]-b[0]).map(([key,{finger}])=>({key,finger}));
  const support=ctx.rules.dynamicHolds?heldSupports(active,time):[];
  const pose=ctx.physical.pose(center,pairs,{support,thumbPair,releaseWitness});
  return {...pose,group:index,members:active.map(a=>({attackId:a.note.id,key:a.note.pitch,finger:a.finger}))};
}

function heldSupports(active,time) {
  return active.filter(({note})=>note.time<time-primaryEpsilon&&note.end>time+primaryEpsilon)
    .map(({note,finger})=>({attackId:note.id,key:note.pitch,finger,onset:note.time,end:note.end}));
}

function primaryBoundPose(ctx,index,locally,center) {
  const active=bindActive(ctx,index,locally);
  const pose=primaryPose(ctx,index,active,center);
  if(pose.ok||!ctx.rules.dynamicHolds||index===0||ctx.bricks[index]!==ctx.bricks[index-1]||
      ctx.dynamicCenters.has(index)||ctx.dynamicCenters.has(index-1))return pose;
  const time=ctx.groups[index].time;
  const prior=bindActive(ctx,index-1,locally);
  const support=heldSupports(prior,ctx.groups[index-1].time)
    .filter(contact=>Math.abs(contact.end-time)<=primaryEpsilon);
  if(!support.length)return pose;
  const before=primaryPose(ctx,index-1,prior);
  // A discrete witness immediately before release must still work
  // immediately afterwards without moving the nominal center.
  if(!before.witnessKeys?.length)return pose;
  const releaseWitness={support,witnessKeys:before.witnessKeys,group:index-1,time};
  return primaryPose(ctx,index,active,center,{releaseWitness});
}

function attackReach(ctx,n,finger,locally,center=n.brick?.c) {
  if(ctx.physical.reach(center,n.pitch,finger))return null;
  if(ctx.rules.dynamicHolds){
    const pose=primaryBoundPose(ctx,n.group,locally,center);
    if(pose.evidence==='HELD_CONTACT_JOINT_MODEL'||pose.evidence==='AT_SUPPORT_RELEASE')return null;
    if(!pose.ok&&heldSupports(bindActive(ctx,n.group,locally),n.time).length)return {deferred:true};
  }
  return compactReason(center==null?'NO_POSITION_CENTER':'FINGER_KEY_OUTSIDE_FRAME',
    {id:n.id,key:n.pitch,finger,center,model:ctx.physical.describeReach?.(center,n.pitch,finger)});
}

function heldTrajectoryFailures(poses) {
  const failures=[];
  let previous=null, witnesses=[], dynamic=false;
  for(const pose of poses){
    if(!pose.witnessKeys?.length){previous=null;continue;}
    const modelled=['HELD_CONTACT_JOINT_MODEL','AT_SUPPORT_RELEASE'].includes(pose.evidence);
    const sameSupport=previous&&pose.group===previous.group+1&&pose.center===previous.center&&
      (pose.releaseWitness||pose.support.some(s=>previous.support.some(p=>p.attackId===s.attackId)));
    witnesses=sameSupport?witnesses.filter(key=>pose.witnessKeys.includes(key)):pose.witnessKeys;
    dynamic=modelled||Boolean(sameSupport&&dynamic);
    if(!witnesses.length&&dynamic){
      failures.push(compactReason('NO_COMMON_HELD_TRAJECTORY_WITNESS',{
        from:previous.group,to:pose.group,fromKeys:previous.witnessKeys,toKeys:pose.witnessKeys,
        support:pose.support
      }));
      witnesses=pose.witnessKeys;
    }
    previous=pose;
  }
  return failures;
}

function boundaryCheck(ctx,boundary,tentative) {
  const get=id=>tentative.get(id)??ctx.assigned.get(id)?.finger;
  if(boundary.fromPosition.center==null||boundary.toPosition.center==null)
    return {id:boundary.id,state:'PENDING',reasons:['POSITION_NOT_DETERMINED']};
  if(boundary.fromPosition.center===boundary.toPosition.center)
    return {id:boundary.id,state:'APPLICABLE',mechanisms:[],reasons:['SAME_POSITION']};
  const library=[];
  let closed=0;
  let specialized=false;
  const seen=new Set();
  for(const p of boundary.combinations)for(const a of p.from.attackIds)for(const b of p.to.attackIds){
    const from=get(a),to=get(b);
    if(from==null||to==null)continue;
    closed++;
    for(const code of ['TR02','TR03']) {
      if(boundary.mechanisms[code].status!=='POTENTIAL')continue;
      for(const row of crossLibrary(code,ctx.hand,p.from.key,p.to.key))if(row.fingers[0]===from&&row.fingers[1]===to){
        const key=[code,row.id,a,b].join(':');
        if(!seen.has(key))library.push({code,row:row.id,rank:row.rank,attackIds:[a,b],fingers:[from,to]});
        seen.add(key);
      }
    }
    if(ctx.specializedLinks?.has(a+'|'+b)) specialized=true;
  }
  if(!closed)return {id:boundary.id,state:'PENDING',reasons:['BOUNDARY_ATTACK_NOT_ASSIGNED']};
  library.sort((a,b)=>Number(a.rank!=='main')-Number(b.rank!=='main'));
  if(boundary.holds.length)return {id:boundary.id,state:'UNVERIFIED',
    reasons:['MOTION_WITH_SUSTAIN_REQUIRES_TRAJECTORY_EVIDENCE'],library,
    holds:boundary.holds,substitution:boundary.mechanisms.TR04};
  if(specialized)return {id:boundary.id,state:'APPLICABLE',selected:'MS07_LIBRARY_TRANSITION',library};
  if(library.length)return {id:boundary.id,state:'APPLICABLE',selected:library[0].code,library};
  if(boundary.mechanisms.TR01.status==='POTENTIAL')return {id:boundary.id,state:'APPLICABLE',selected:'TR01',library,
    reasons:['TRANSFER_AFTER_RELEASE','TIMING_NOT_PHYSICALLY_CONFIRMED']};
  return {id:boundary.id,state:'REJECTED',reasons:['NO_APPLICABLE_TRANSITION'],library,
    mechanismChecks:boundary.mechanisms};
}

function tr01Evidence(ctx,boundary,tentative,check) {
  const {center:fromCenter}=boundary.fromPosition,{center:toCenter}=boundary.toPosition;
  const get=id=>tentative.get(id)??ctx.assigned.get(id)?.finger;
  if(boundary.mechanisms.TR01.status!=='POTENTIAL'||fromCenter==null||toCenter==null||fromCenter===toCenter)return null;
  const left=bindActive(ctx,boundary.fromGroup,tentative),right=bindActive(ctx,boundary.toGroup,tentative);
  const witnesses=(center,active)=>ctx.physical.transitionWitnesses?.(center,
    active.map(p=>({key:p.note.pitch,finger:p.finger})))??[];
  const neighboring=(note,axis)=>{
    const repeats=[];
    let next=ctx.notes.get(ctx.neighbors.get(note.id)?.[axis]);
    while(next&&next.brick===note.brick&&next.pitch===note.pitch&&next.group!==note.group){
      repeats.push(next.id);
      next=ctx.notes.get(ctx.neighbors.get(next.id)?.[axis]);
    }
    if(!next||next.brick!==note.brick||next.group===note.group)
      return repeats.length?{id:repeats[0],finger:get(repeats[0])??null,repeats,coordination:'SAME_KEY'}:null;
    const id=next.id,finger=get(id);
    const candidates=finger==null?basicFingers.filter(f=>{
      if(!ctx.physical.reach(next.brick.c,next.pitch,f))return false;
      const hypothesized=new Map(tentative).set(id,f);
      return ctx.affected.get(id).every(group=>primaryBoundPose(ctx,group,hypothesized).ok);
    }):[finger];
    const expected=Math.sign(next.pitch-note.pitch)*(ctx.hand==='L'?-1:1);
    const directionOf=f=>!expected?'SAME_KEY':f===note.finger?'REUSE_OTHER_KEY':
      Math.sign(f-note.finger)===expected?'ALIGNED':'AGAINST_DIRECTION';
    const outcomes=[...new Set(candidates.map(directionOf))];
    return {id,key:next.pitch,finger:finger??null,candidates,repeats,
      coordination:outcomes.length===1?outcomes[0]:null};
  };
  const lastRelease=Math.max(...ctx.groupActive[boundary.fromGroup].map(n=>n.end));
  const release={lastRelease,nextOnset:boundary.boundaryTime,notatedGap:boundary.boundaryTime-lastRelease,
    unit:'SCORE_QUARTER_NOTES'};
  const rows=[];
  for(const a of boundary.outgoingAttacks)for(const b of boundary.incomingAttacks){
    const from={...ctx.notes.get(a.id),finger:get(a.id)??null};
    const to={...ctx.notes.get(b.id),finger:get(b.id)??null};
    rows.push(describeTR01({from,to,centers:[fromCenter,toCenter],hand:ctx.hand,holds:boundary.holds,release,
      leftWitness:from.finger==null?[]:witnesses(fromCenter,left),
      rightWitness:to.finger==null?[]:witnesses(toCenter,right),
      neighbors:[from.finger==null?null:neighboring(from,0),to.finger==null?null:neighboring(to,1)]}));
  }
  return {id:boundary.id,mechanism:check.selected??null,state:check.state,reasons:check.reasons??[],pairs:rows};
}

function traceTR01(ctx,bindings,check) {
  if(!ctx.rules.dynamicTR01)return check;
  const tentative=new Map(bindings);
  const boundaries=new Set(bindings.flatMap(([id])=>ctx.byBoundary.get(id)??[]));
  const tr01=[...boundaries].flatMap(b=>{
    const verified=check.transitions?.find(t=>t.id===b.id)??boundaryCheck(ctx,b,tentative);
    const evidence=tr01Evidence(ctx,b,tentative,verified);
    return evidence?[evidence]:[];
  });
  return tr01.length?{...check,tr01}:check;
}

// Compare a complete free boundary only. Polyphonic boundary pairs and
// differences in transition mechanism stay with the approved legacy policy.
function rankTR01(options) {
  const compare=(a,b)=>{
    const left=a.check.tr01??[],right=b.check.tr01??[];
    if(!left.length||left.length!==right.length)return 0;
    let preferred=false;
    for(const t of left){
      const other=right.find(r=>r.id===t.id);
      if(t.mechanism!=='TR01'||other?.mechanism!=='TR01'||t.pairs.length!==1||other.pairs.length!==1)return 0;
      const order=compareTR01(t.pairs[0],other.pairs[0]);
      if(order==null||order>0)return 0;
      preferred ||= order<0;
    }
    return preferred?-1:0;
  };
  const rejected=new Map();
  for(const x of options){
    const dominating=options.filter(y=>y!==x&&compare(y,x)<0);
    if(dominating.length)rejected.set(x,dominating.map(y=>y.p.bindings));
  }
  return {remaining:options.filter(x=>!rejected.has(x)),rejected};
}

function bindActive(ctx,group,locally) {
  return ctx.groupActive[group].flatMap(note=>{
    const finger=locally.get(note.id)??ctx.assigned.get(note.id)?.finger;
    return finger==null?[]:[{note,finger}];
  });
}

// Each run of a library fingering in natural finger order must fit one
// transient hand frame. A library crossover may start a new frame only
// after all previous contacts release, or with the same witnessed center.
function arpTrajectory(ctx,bindings,locally,affected) {
  const rows=bindings.map(([id,finger])=>({note:ctx.notes.get(id),finger}));
  const phases=[];
  const handedness=ctx.hand==='R'?1:-1;
  for(const [i,row] of rows.entries()){
    const prior=rows[i-1];
    const crossover=prior&&((row.finger-prior.finger)*(row.note.pitch-prior.note.pitch)*handedness<0);
    if(!i||crossover)phases.push({startGroup:row.note.group,rows:[],groups:[],
      entry:crossover?{from:prior.note.id,to:row.note.id,distance:Math.abs(row.note.pitch-prior.note.pitch)}:null});
    phases.at(-1).rows.push(row);
  }
  let index=0;
  for(const group of [...affected].sort((a,b)=>a-b)){
    while(phases[index+1]?.startGroup<=group)index++;
    phases[index].groups.push({group,active:bindActive(ctx,group,locally)});
  }
  let previous=new Map();
  const evidence=[];
  for(const [phaseIndex,phase] of phases.entries()){
    const candidates=new Map();
    const unavailable=[];
    const rejectedPoses=[];
    const blockedHoldCenters=[];
    const forced=phase.groups.some(({group})=>ctx.groupActive[group].some(n=>n.group<phase.startGroup));
    const priorGroup=phase.startGroup-1;
    const entryHeld=phaseIndex===0&&ctx.groupActive[phase.startGroup].some(n=>n.group<phase.startGroup);
    const entryCenter=ctx.dynamicCenters.get(priorGroup)??ctx.bricks[priorGroup]?.c;
    const exitGroup=phase.groups.at(-1).group+1;
    const exitHeld=phaseIndex===phases.length-1&&ctx.groupActive[exitGroup]?.some(n=>n.group<exitGroup);
    const exitCenter=ctx.dynamicCenters.get(exitGroup)??ctx.bricks[exitGroup]?.c;
    const preferred=ctx.bricks[phase.startGroup]?.c;
    const centers=Array.from({length:88},(_,i)=>i+21);
    if(preferred!=null)centers.sort((a,b)=>Math.abs(a-preferred)-Math.abs(b-preferred)||a-b);
    for(const center of centers){
      if(!phase.rows.every(({note,finger})=>ctx.physical.reach(center,note.pitch,finger))){
        unavailable.push(center);
        continue;
      }
      if((entryHeld&&center!==entryCenter)||(exitHeld&&center!==exitCenter)){
        blockedHoldCenters.push(center);
        continue;
      }
      const poses=[];
      for(const {group,active} of phase.groups){
        if(ctx.dynamicCenters.has(group)&&ctx.dynamicCenters.get(group)!==center){
          poses.push({ok:false,reasons:[compactReason('OTHER_ARPEGGIO_CENTER_ALREADY_FIXED',{group,center})]});
          break;
        }
        const pose=primaryPose(ctx,group,active,center);
        poses.push(pose);
        if(!pose.ok)break;
      }
      if(poses.some(p=>!p.ok)){
        rejectedPoses.push({center,reasons:poses.at(-1).reasons,members:poses.at(-1).members});
        continue;
      }
      const predecessor=previous.has(center)?center:forced?null:previous.keys().next().value;
      if(phase.entry&&predecessor==null)continue;
      candidates.set(center,{center,predecessor,poses});
    }
    if(!candidates.size){
      const rule=unavailable.length===centers.length?'F01':rejectedPoses.length&&!blockedHoldCenters.length?'F03':'F04';
      return {ok:false,filter:rule,reasons:[compactReason('MS07_NO_DYNAMIC_FRAME',{
        entry:phase.entry,attackIds:phase.rows.map(r=>r.note.id),unavailable,rejectedPoses,
        sustainedAcrossEntry:Boolean(phase.entry&&forced),previousCenters:[...previous.keys()],
        blockedHoldCenters,entryHeld,entryCenter,exitHeld,exitCenter
      })]};
    }
    evidence.push({phase,candidates});
    previous=candidates;
  }
  const result=[];
  let center=previous.keys().next().value;
  for(const {phase,candidates} of evidence.reverse()){
    const item=candidates.get(center);
    result.unshift({center,entry:phase.entry,attackIds:phase.rows.map(r=>r.note.id),
      groups:phase.groups.map(r=>r.group),poses:item.poses,availableCenters:[...candidates.keys()]});
    center=item.predecessor;
  }
  return {ok:true,path:result};
}

function neighboringArpInterfaces(ctx, bindings) {
  const first=ctx.notes.get(bindings[0][0]);
  const last=ctx.notes.get(bindings.at(-1)[0]);
  const before=ctx.notes.get(ctx.neighbors.get(first.id)?.[0]);
  const after=ctx.notes.get(ctx.neighbors.get(last.id)?.[1]);
  return [before?.group<first.group?[before.id,first.id]:null,last.group<after?.group?[last.id,after.id]:null].filter(Boolean);
}

function arpInterfaceCheck(ctx,[a,b],locally) {
  const from=ctx.notes.get(a),to=ctx.notes.get(b);
  const centers=[from,to].map(n=>ctx.dynamicCenters.get(n.group)??n.brick?.c);
  const fingers=[a,b].map(id=>locally.get(id)??ctx.assigned.get(id)?.finger??null);
  const active=ctx.groupActive[to.group].filter(n=>n.group<to.group).map(n=>n.id);
  const base={attackIds:[a,b],centers,fingers,held:active,releaseWindow:to.time-from.end};
  if(centers.some(c=>c==null)||fingers.includes(null))return {...base,state:'PENDING',reasons:['NEIGHBOR_OR_CENTER_NOT_ASSIGNED']};
  if(centers[0]===centers[1])return {...base,state:'APPLICABLE',selected:'SAME_TRANSIENT_FRAME'};
  if(active.length)return {...base,state:'UNVERIFIED',reasons:['MS07_INTERFACE_WITH_SUSTAIN_REQUIRES_TRAJECTORY_EVIDENCE']};
  return {...base,state:'APPLICABLE',selected:'TR01',
    reasons:['TRANSFER_AFTER_RELEASE','TIMING_NOT_PHYSICALLY_CONFIRMED']};
}

function checkPrimary(ctx, bindings, links = [], arpeggio=false) {
  const locally=new Map(bindings);
  const affected=new Set(), boundaries=new Set();
  const reach=[],busy=[],same=[];
  for(const [id,finger] of bindings){
    const n=ctx.notes.get(id);
    const failure=!arpeggio&&attackReach(ctx,n,finger,locally);
    if(failure&&!failure.deferred)reach.push(failure);
    if(ctx.assigned.has(id)&&ctx.assigned.get(id).finger!==finger)
      same.push(compactReason('ASSIGNMENT_IMMUTABLE',{id,finger,existing:ctx.assigned.get(id).finger}));
    for(const index of ctx.affected.get(id)){
      affected.add(index);
      for(const other of ctx.groupActive[index]){
        if(other.id===id)continue;
        const f=locally.get(other.id)??ctx.assigned.get(other.id)?.finger;
        if(f===finger && other.pitch!==n.pitch)busy.push(compactReason('FINGER_BUSY',{id,other:other.id,key:n.pitch,finger,atGroup:index,
          otherKey:other.pitch,otherOnset:other.time,otherEnd:other.end}));
      }
    }
    for(const boundary of ctx.byBoundary.get(id)??[])boundaries.add(boundary);
  }
  if(reach.length)return {ok:false,filter:'F01',reasons:reach};
  if(busy.length)return {ok:false,filter:'F02',reasons:busy};
  const trajectory=arpeggio?arpTrajectory(ctx,bindings,locally,affected):null;
  if(trajectory&&!trajectory.ok)return trajectory;
  const zones=new Map(bindings.map(([id])=>[id,'GREEN']));
  const poses=[];
  const selectedPoses=trajectory?new Map(trajectory.path.flatMap(phase=>phase.poses.map(p=>[p.group,p]))):null;
  for(const group of [...affected].sort((a,b)=>a-b)){
    const active=bindActive(ctx,group,locally);
    const pose=selectedPoses?.get(group)??primaryBoundPose(ctx,group,locally);
    poses.push(pose);
    if(!pose.ok)return {ok:false,filter:'F03',reasons:pose.reasons,poses};
    if(pose.zone==='YELLOW')for(const {note} of active)if(locally.has(note.id))zones.set(note.id,'YELLOW');
  }
  const continuity=heldTrajectoryFailures(poses);
  if(continuity.length)return {ok:false,filter:'F03',reasons:continuity,poses};
  if(same.length)return {ok:false,filter:'F04',reasons:same,poses};
  const checked={...ctx,specializedLinks:new Set([...(ctx.specializedLinks??[]),...links]),
    dynamicCenters:new Map(ctx.dynamicCenters)};
  for(const phase of trajectory?.path??[])for(const group of phase.groups)checked.dynamicCenters.set(group,phase.center);
  const newInterfaces=trajectory?neighboringArpInterfaces(ctx,bindings):[];
  const interfaces=[...ctx.arpInterfaces,...newInterfaces].filter(pair=>pair.some(id=>locally.has(id)))
    .map(pair=>arpInterfaceCheck(checked,pair,locally));
  const transitions=[...boundaries].map(b=>boundaryCheck(checked,b,locally));
  const rejected=[...transitions,...interfaces].filter(b=>['REJECTED','UNVERIFIED'].includes(b.state));
  if(rejected.length)return {ok:false,filter:'F04',reasons:rejected,poses,transitions};
  return {ok:true,zones:Object.fromEntries(zones),poses,transitions,
    ...(interfaces.length?{interfaces}:{}),...(trajectory?{trajectory:trajectory.path,newInterfaces}: {})};
}

const plan=(source,bindings,evidence={},tier=0,links=[])=>({source,bindings,evidence,tier,links});
const mapKeys=(keys,fs,notes)=>notes.map(n=>[n.id,fs[keys.indexOf(n.pitch)]]);
function orderedFingerSets(size, hand) {
  const sets=[];
  const visit=(from,items)=>{
    if(items.length===size){sets.push(hand==='R'?items:[...items].reverse());return;}
    for(let f=from;f<=5-(size-items.length-1);f++)visit(f+1,[...items,f]);
  };
  visit(1,[]);
  return sets;
}

const doubleRows=[
  ['R',0,4,[1,3]],['R',0,5,[1,4]],['R',2,5,[2,5]],['R',0,7,[1,5]],
  ['L',7,5,[4,1]],['L',5,7,[5,1]]
];
const alternatingRows=['23','12','34','45','13','24','35','15'];
const pitchClassPrimary=k=>(k%12+12)%12;

function arpPlans(s,elements,library) {
  const out=[];
  const seen=new Set();
  const size=elements.length;
  for(const ref of s.library??[]){
    const row=library.arps.find(r=>r.provenance.rowId===ref.provenance.rowId&&r.hand===library.hand);
    if(!row)continue;
    const primary=ref.direction===1?'up':'down';
    const records=[{[primary]:row[primary],cycle:ref.direction===1?row.cycle:null,provenance:row.provenance,main:true},
      ...row.alternatives];
    const links=elements.slice(1).flatMap((next,i)=>elements[i].at(-1).brick?.id!==next[0].brick?.id
      ? [elements[i].at(-1).id+'|'+next[0].id]:[]);
    const add=(fs,record,field,offset,tier)=>{
      if(fs.length!==size||fs.some(f=>!basicFingers.includes(f)))return;
      const key=fs.join('')+'|'+(record.provenance.source??'');
      if(seen.has(key))return;
      seen.add(key);
      out.push(plan('ARPEGGIO_LIBRARY',elements.flatMap((notes,i)=>notes.map(n=>[n.id,fs[i]])),
        {reference:record.provenance,field,offset,direction:ref.direction,phase:ref.phase,
          row:row.id,rank:tier},tier,links));
    };
    for(const record of records){
      const sequence=record[primary]??(ref.direction===1?record.start:null);
      if(sequence)for(let offset=0;offset+size<=sequence.length;offset++){
        if(mod3(offset*ref.direction)!==ref.phase)continue;
        add(sequence.slice(offset,offset+size),record,primary,offset,record.main&&offset===0?0:1);
      }
      if(ref.direction===1&&record.cycle?.length===3)
        add(Array.from({length:size},(_,i)=>record.cycle[mod3(ref.phase+i)]),record,'cycle',ref.phase,record.main?0:1);
    }
  }
  return out.sort((a,b)=>a.tier-b.tier);
}

function specializedPlans(s,elements,ctx,library) {
  const notes=elements.flat();
  const keys=[...new Set(notes.map(n=>n.pitch))].sort((a,b)=>a-b);
  const mapped=(source,variants,tier)=>variants.map(fs=>plan(source,mapKeys(keys,fs,notes),{keys,fingers:fs},tier));
  const hand=ctx.hand;
  if(s.type==='MS07')return arpPlans(s,elements,{...library,hand});
  if(s.type==='MS05'||s.type==='MS06'){
    const key=[hand,pitchClassPrimary(keys[0]),...keys.map(k=>k-keys[0])].join(':');
    return [...(library.chords[key]??[]).map(v=>plan('CHORD_LIBRARY',mapKeys(keys,v.fingers,notes),v,v.rank===0?0:1)),
      ...mapped('INDIVIDUAL_CHORD',orderedFingerSets(keys.length,hand),2)];
  }
  if(s.type==='MS11')return mapped('BEGINNER_OCTAVE',[[...(hand==='R'?[1,5]:[5,1])]],0);
  if(s.type==='MS10'){
    const rows=doubleRows.filter(([h,root,d])=>h===hand&&root===pitchClassPrimary(keys[0])&&
      d===keys[1]-keys[0]&&primaryColors(keys)==='WW');
    return [...rows.map((r)=>plan('DOUBLE_LIBRARY',mapKeys(keys,r[3],notes),{rule:'§31',keys,fingers:r[3]},0)),
      ...mapped('INDIVIDUAL_DOUBLE',orderedFingerSets(2,hand),2)];
  }
  if(s.type==='MS08'){
    const possible=rows=>rows.map(row=>[...row].map(Number)).map(x=>hand==='R'?x:x.reverse());
    return [...mapped('ALTERNATION_LIBRARY',possible(alternatingRows),0),...mapped('INDIVIDUAL_ALTERNATION',possible(['14','25']),2)];
  }
  const melody=elements.map(notes=>notes[0].pitch);
  const scales=(library.scales??[]).filter(row=>row.hand===hand&&row.pitches.length===melody.length&&
    row.pitches.every((key,i)=>key===melody[i])&&row.fingers.length===melody.length)
    .map(row=>plan('SCALE_LIBRARY',elements.flatMap((notes,i)=>notes.map(n=>[n.id,row.fingers[i]])),row,row.rank===0?0:1));
  return [...scales,...mapped('ADJACENT_FINGERS',Array.from({length:Math.max(0,6-keys.length)},(_,i)=>{
    const fs=Array.from({length:keys.length},(_,j)=>i+j+1);
    return hand==='R'?fs:fs.reverse();
  }),2)];
}
function primaryRepeat(ctx,structure,elements,patterns) {
  if(!structure.patternIds?.length)return null;
  const first=elements[0][0];
  const last=elements.at(-1).at(-1);
  const shape=(note, id)=>{
    const x=ctx.notes.get(id);
    return x?[x.pitch-note.pitch,Math.sign(x.brick?.c-note.brick?.c),x.time-note.time]:null;
  };
  const context=(notes)=>[
    shape(notes[0],ctx.neighbors.get(notes[0].id)?.[0]),shape(notes.at(-1),ctx.neighbors.get(notes.at(-1).id)?.[1])
  ];
  const actual=elements.flat();
  for(const p of patterns){
    if(!structure.patternIds.includes(p.id))continue;
    for(const target of p.occ){
      if(first.group<target.i||last.group>=target.i+p.len)continue;
      for(const source of p.occ){
        if(source.i>=target.i)continue;
        const delta=target.shift-source.shift;
        const groupShift=target.i-source.i;
        const earlier=actual.map(n=>ctx.groupActive[n.group-groupShift]?.find(other=>
          other.group===n.group-groupShift&&other.pitch===n.pitch-delta&&other.line===n.line));
        if(earlier.some(n=>!n||!ctx.assigned.has(n.id)||ctx.byStructure.get(n.id)?.type!==structure.type))continue;
        if(earlier.some((n,i)=>n.brick?.c==null||n.brick.c+delta!==actual[i].brick?.c))continue;
        const [priorIn,priorOut]=context(earlier),[nowIn,nowOut]=context(actual);
        const same=(a,b)=>a===null||b===null?a===b:a.every((n,i)=>Math.abs(n-b[i])<primaryEpsilon);
        if(!same(priorIn,nowIn)||!same(priorOut,nowOut))continue;
        return {patternId:p.id,shift:delta,priorAttackIds:earlier.map(n=>n.id),
          bindings:actual.map((n,i)=>[n.id,ctx.assigned.get(earlier[i].id).finger])};
      }
    }
  }
  return null;
}

function commitPrimary(ctx,structure,chosen,result,decision) {
  if(chosen.bindings.some(([id])=>ctx.assigned.has(id)))throw Error('Internal attempt to change an assigned attack');
  for(const [id,finger] of chosen.bindings)ctx.assigned.set(id,{
    finger,zone:result.zones[id],source:chosen.source,algorithm:structure.type,decision,
    library:chosen.evidence?.provenance??chosen.evidence?.reference??null
  });
  for(const link of chosen.links)ctx.specializedLinks.add(link);
  for(const phase of result.trajectory??[])for(const group of phase.groups)ctx.dynamicCenters.set(group,phase.center);
  ctx.arpInterfaces.push(...(result.newInterfaces??[]));
}

function freeChoice(ctx,s,notes,reuse) {
  const id=notes[0].id;
  const row=notes[0];
  const attempts=basicFingers.map(finger=>{
    const p=plan('INDIVIDUAL_FREE',notes.map(n=>[n.id,finger]),{finger});
    return {p,check:traceTR01(ctx,p.bindings,checkPrimary(ctx,p.bindings))};
  });
  let options=attempts.filter(x=>x.check.ok);
  const filters=['F01','F02','F03','F04'].map((name,i,list)=>{
    const pass=attempts.filter(a=>a.check.ok||list.indexOf(a.check.filter)>i).map(a=>a.p.evidence.finger);
    const before=attempts.filter(a=>a.check.ok||list.indexOf(a.check.filter)>=i).map(a=>a.p.evidence.finger);
    return {name,before,remaining:pass,rejected:attempts.filter(a=>a.check.filter===name)
      .map(a=>({finger:a.p.evidence.finger,reasons:a.check.reasons}))};
  });
  const comfortable=(notes,finger)=>notes.every(n=>ctx.physical.reach(n.brick?.c,n.pitch,finger)==='GREEN');
  const sameKey = f=>[...ctx.assigned].some(([id,a])=>{
    const n=ctx.notes.get(id);return n.brick?.id===row.brick?.id&&n.pitch===row.pitch&&a.finger===f&&a.zone==='GREEN';
  });
  const [before,after]=ctx.neighbors.get(id)??[];
  const natural=f=>{
    const keys=[before,after].flatMap((x,i)=>{
      const n=ctx.notes.get(x),known=ctx.assigned.get(x);
      if(!known||!n||n.pitch===row.pitch||n.brick?.id!==row.brick?.id)return [];
      return [Math.sign(f-known.finger)===Math.sign(row.pitch-n.pitch)*(ctx.hand==='R'?1:-1)];
    });
    return keys.length&&keys.every(Boolean)?1:0;
  };
  const winnerFromReuse=reuse?.bindings.find(([n])=>n===id)?.[1];
  const steps=[];
  const choose=(criterion,score)=>{
    if(options.length<=1)return;
    const top=Math.max(...options.map(score));
    options=options.filter(x=>score(x)===top);
    steps.push({criterion,remaining:options.map(x=>x.p.evidence.finger)});
  };
  const green=x=>Number(notes.every(n=>x.check.zones[n.id]==='GREEN'));
  const knownGreen=x=>Number(sameKey(x.p.evidence.finger)&&comfortable(notes,x.p.evidence.finger)&&green(x));
  if(ctx.rules.dynamicTR01&&options.some(a=>a.check.tr01?.length)){
    const ranked=rankTR01(options);
    if(ranked.remaining.length)options=ranked.remaining;
    steps.push({criterion:'TR01_DYNAMIC_COMFORT',status:ranked.rejected.size&&ranked.remaining.length?'GEOMETRIC_PREFERENCE':'COMFORT_UNDETERMINED_KEEP_EXISTING_PREFERENCES',
      remaining:options.map(a=>a.p.evidence.finger),
      excluded:[...ranked.rejected].map(([a,by])=>({finger:a.p.evidence.finger,by}))});
  }
  if(s.type==='MS01'||s.type==='MS12')choose('ESTABLISHED_COMFORTABLE_KEY_FINGER',knownGreen);
  choose('GREEN_BEFORE_YELLOW',green);
  if(options.length>1&&options.some(x=>x.p.evidence.finger===winnerFromReuse)) {
    options=options.filter(x=>x.p.evidence.finger===winnerFromReuse);
    steps.push({criterion:'§18_COMPATIBLE_STAGE_ONE_REPEAT',remaining:[winnerFromReuse]});
  }
  if(s.type==='MS09'){
    choose('ESTABLISHED_COMFORTABLE_KEY_FINGER',knownGreen);
    choose('NATURAL_DIRECTION',x=>natural(x.p.evidence.finger));
    if(options.length>1)steps.push({criterion:'MINIMUM_ADAPTATION',status:'UNRESOLVED_NO_APPROVED_METRIC',
      neighbors:[before??null,after??null],remaining:options.map(x=>x.p.evidence.finger)});
    if(primaryBlack(row.pitch))choose('CENTRAL_ON_BLACK',x=>Number(centralFinger(x.p.evidence.finger)));
  }
  choose('CENTRAL_FINGER',x=>Number(centralFinger(x.p.evidence.finger)));
  if(options.length>1)steps.push({criterion:'TECHNICAL_FINGER_NUMBER_TIE',remaining:options.map(x=>x.p.evidence.finger)});
  return {attempts,filters,steps,winner:options[0]??null};
}

function specializedChoice(ctx,s,plans,reuse) {
  const trace=[];
  const tiers=[...new Set(plans.map(p=>p.tier))].sort((a,b)=>a-b);
  for(const tier of tiers){
    const candidates=plans.filter(p=>p.tier===tier);
    const pass=[];
    for(const p of candidates){
      const check=traceTR01(ctx,p.bindings,checkPrimary(ctx,p.bindings,p.links,ctx.rules.dynamicMS07&&s.type==='MS07'));
      trace.push({p,check});
      if(!check.ok)continue;
      pass.push({p,check});
      if(p.source.endsWith('_LIBRARY')&&p.source!=='ALTERNATION_LIBRARY')return {winner:pass[0],trace,
        rule:tier===0?'PRIMARY_LIBRARY':'FIRST_APPLICABLE_LIBRARY_ALTERNATIVE'};
    }
    if(!pass.length)continue;
    const repeat=reuse&&new Map(reuse.bindings);
    const score=({p,check})=>{
      const compatible=repeat&&p.bindings.every(([id,f])=>repeat.get(id)===f);
      const green=Object.values(check.zones).every(z=>z==='GREEN');
      const blackCentral=p.bindings.filter(([id,f])=>primaryBlack(ctx.notes.get(id).pitch)&&centralFinger(f)).length;
      const close=s.type==='MS08'&&s.distances.every(d=>Math.abs(d)<=2)
        && [...new Set(p.bindings.map(([,f])=>f))].sort().join('')==='23';
      return [Number(!green),Number(!compatible),Number(!close),s.type==='MS05'||s.type==='MS06'?-blackCentral:0];
    };
    pass.sort((a,b)=>compareTuple(score(a),score(b)));
    return {winner:pass[0],trace,rule:'PHYSICAL_COMFORT_THEN_APPROVED_PREFERENCES',
      tied:pass.filter(x=>compareTuple(score(x),score(pass[0]))===0).map(x=>x.p.evidence)};
  }
  return {winner:null,trace,rule:'NO_APPLICABLE_CANDIDATE'};
}

function boundaryAudit(ctx,boundary,tentative,specialWaiting=new Set(),selected=new Set(),includeTR01=true) {
  const check=boundaryCheck(ctx,boundary,tentative);
  const describe=id=>{
    const n=ctx.notes.get(id);
    return {id,key:n.pitch,finger:tentative.get(id)??ctx.assigned.get(id)?.finger??null,
      onset:n.time,end:n.end,brickId:n.brick?.id,structureId:ctx.byStructure.get(id)?.id,
      specialSelected:selected.has(id)};
  };
  const outgoing=boundary.outgoingAttacks.map(n=>describe(n.id));
  const incoming=boundary.incomingAttacks.map(n=>describe(n.id));
  const holds=boundary.holds.map(n=>({...n,...describe(n.attackId)}));
  const contacts=[...outgoing,...incoming,...holds];
  const missing=contacts.filter(n=>n.finger==null);
  const category=missing.some(n=>specialWaiting.has(n.id))?'AWAITING_ADAPTATION':
    missing.length?'UNCHECKABLE_MISSING_ASSIGNMENT':
    check.state==='APPLICABLE'?(contacts.some(n=>n.specialSelected)?'CONFIRMED_SPECIAL':'CONFIRMED_STANDARD'):
    check.state==='REJECTED'?'INCOMPATIBLE':'UNCHECKABLE_UNVERIFIED';
  return {...check,category,hand:ctx.hand,routeId:ctx.route.id,
    fromPosition:boundary.fromPosition,toPosition:boundary.toPosition,
    fromBrickId:boundary.fromBrickId,toBrickId:boundary.toBrickId,
    outgoing,incoming,holds,missing:missing.map(n=>n.id),mechanismChecks:boundary.mechanisms,
    outgoingTime:boundary.lastAttackTime,incomingTime:boundary.boundaryTime,combinations:boundary.combinations,
    verificationScope:'EXISTING_TRANSITION_MODEL',
    ...(ctx.rules.dynamicTR01&&includeTR01?{tr01:tr01Evidence(ctx,boundary,tentative,check)}:{})};
}

function specialVerification(ctx,attacks,thumbPair,{stageIds=attacks.map(a=>a.id),until,provisional=false}={}){
  const own=new Set(stageIds);
  const overlays=attacks.map(a=>({note:{...ctx.notes.get(a.id),time:a.onset,end:a.end},finger:a.finger}));
  const context=[...ctx.notes.values()].filter(n=>!own.has(n.id));
  const first=Math.min(...stageIds.map(id=>ctx.notes.get(id).time));
  const end=Math.max(...attacks.map(a=>a.end));
  const failures=[],pending=[],poses=[],boundaries=[];
  const timeline=new Map(ctx.groups.flatMap((g,i)=>g.time>=first-primaryEpsilon&&g.time<=end+primaryEpsilon?[[g.time,i]]:[]));
  for(const a of attacks)timeline.set(a.onset,ctx.notes.get(a.id).group);
  for(const [time,index] of [...timeline].sort((a,b)=>a[0]-b[0])){
    if(until!=null&&time>until+primaryEpsilon)continue;
    const contacts=overlays.filter(a=>a.note.time<=time+primaryEpsilon&&a.note.end>time+primaryEpsilon);
    if(!contacts.length)continue;
    const sounding=context.filter(n=>n.time<=time+primaryEpsilon&&n.end>time+primaryEpsilon);
    const missing=sounding.filter(n=>!ctx.assigned.has(n.id));
    if(missing.length)pending.push({code:'NEIGHBOR_ASSIGNMENT_MISSING',time,attackIds:missing.map(n=>n.id)});
    const active=[...contacts,...sounding.flatMap(n=>ctx.assigned.has(n.id)?[{note:n,finger:ctx.assigned.get(n.id).finger}]:[])];
    // The thumb exception belongs only to two contacts of this selected chord.
    const pair=thumbPair?.every(key=>contacts.some(a=>a.note.pitch===key&&a.finger===1))?thumbPair:null;
    const pose=primaryPose(ctx,index,active,undefined,{thumbPair:pair,sounding:[...sounding,...contacts.map(a=>a.note)],time});
    if(!pose.ok)failures.push(...pose.reasons.map(reason=>({...reason,time,group:index})));
    const newNotes=contacts.filter(a=>Math.abs(a.note.time-time)<=primaryEpsilon);
    if(pose.ok&&pose.evidence!=='HELD_CONTACT_JOINT_MODEL')for(const {note,finger} of newNotes){
      if(!pair?.includes(note.pitch)&&!ctx.physical.reach(ctx.bricks[index]?.c,note.pitch,finger))
        failures.push({code:'FINGER_KEY_OUTSIDE_FRAME',id:note.id,key:note.pitch,finger,time});
    }
    poses.push({time,...pose});
  }
  if(until==null){
    const map=new Map(attacks.map(a=>[a.id,a.finger]));
    const relevant=ctx.transitionRoute.boundaries.filter(b=>
      [...b.outgoingAttacks,...b.incomingAttacks,...b.holds.map(h=>({id:h.attackId}))].some(n=>own.has(n.id)));
    for(const b of relevant){
      const row=boundaryAudit(ctx,b,map,undefined,undefined,false);
      boundaries.push(row);
      if(row.category==='INCOMPATIBLE')failures.push({code:'SPECIAL_BOUNDARY_INCOMPATIBLE',boundaryId:b.id});
      else if(row.category!=='CONFIRMED_STANDARD')pending.push({code:'SPECIAL_BOUNDARY_UNVERIFIED',boundaryId:b.id,category:row.category});
      if(provisional)pending.push({code:'DRAFT_TIMING_REQUIRES_BOUNDARY_REVIEW',boundaryId:b.id});
    }
    const neighbors=new Set(stageIds.flatMap(id=>ctx.neighbors.get(id)??[]).filter(id=>id!=null&&!own.has(id)));
    for(const id of neighbors)if(!ctx.assigned.has(id))pending.push({code:'NEIGHBOR_ASSIGNMENT_MISSING',attackIds:[id]});
  }
  return {ok:!failures.length,failures,pending,poses,boundaries};
}

export function assignPrimaryFingering({ms,transitions,physical,library,patterns=[],rules={octave:true,dynamicMS07:true,dynamicHolds:true,specialExecution:true,dynamicTR01:true}}) {
  const start=performance.now();
  const ctx=makePrimaryContext(ms,transitions,physical,rules);
  ctx.specializedLinks=new Set();
  const status=new Map();
  const sequence=ctx.route.defaultPartition.map(id=>ctx.route.candidates[id]).sort((a,b)=>
    priority(a.type)-priority(b.type)||a.startGroup-b.startGroup||String(a.id).localeCompare(String(b.id),'en'));
  for(const s of sequence)for(const id of s.attackIds){
    if(ctx.byStructure.has(id))throw Error('Double-owned primary attack '+id);
    ctx.byStructure.set(id,s);
  }
  if(ctx.byStructure.size!==ctx.notes.size)throw Error('Incomplete primary structural partition');
  for(const s of sequence){
    const elements=candidateElements(s,ctx);
    const reuse=primaryRepeat(ctx,s,elements,patterns);
    const primitive=['MS01','MS09','MS12'].includes(s.type);
    const decisions=primitive?elements.map(notes=>({notes})): [{notes:elements.flat()}];
    for(const {notes} of decisions){
      const id=ctx.decisions.length+1;
      const details=primitive?freeChoice(ctx,s,notes,reuse):specializedChoice(ctx,s,specializedPlans(s,elements,ctx,library),reuse);
      const tied=details.tied?.length>1;
      const trace={id,structureId:s.id,type:s.type,attackIds:notes.map(n=>n.id),reuse,
        libraryState:['MS02','MS03','MS04'].includes(s.type)&&library.scales==null?'NO_APPROVED_SCALE_SNAPSHOT':undefined,
        filters:details.filters,preferences:details.steps,attempts:details.attempts??details.trace,
        chosen:details.winner?.p??null,rule:details.rule??(details.winner?'FILTER_CASCADE':'NO_APPLICABLE_CANDIDATE'),
        technicalTie:tied?details.tied:undefined};
      ctx.decisions.push(trace);
      if(details.winner)commitPrimary(ctx,s,details.winner.p,details.winner.check,id);
      else for(const n of notes)status.set(n.id,{failureCodes:[...new Set((details.trace??details.attempts).flatMap(a=>
        a.check.reasons?.map(r=>r.code??r.reasons?.[0]).filter(Boolean)??[]))],kind:s.type==='MS05'&&details.trace.every(a=>a.check.filter!=='F04')
        && n.brick?.c!=null?'SPECIAL_EXECUTION':'UNASSIGNED',decision:id,
        reason:!n.brick||n.brick.c==null?'NO_POSITION_CENTER':
          details.trace?.length===0?'NO_APPROVED_TEMPLATE_OR_FALLBACK':'NO_APPLICABLE_CANDIDATE'});
    }
  }
  const specialStructures=sequence.filter(s=>s.type==='MS05'&&s.attackIds.every(id=>status.get(id)?.kind==='SPECIAL_EXECUTION'));
  const specialExecution=rules.specialExecution?buildSpecialExecution({
    structures:specialStructures,groups:ctx.groups,hand:ctx.hand,byId:id=>ctx.notes.get(id),isBlack:primaryBlack,
    verify:(...args)=>specialVerification(ctx,...args),thumbEvidence:keys=>physical.thumbEvidence?.(keys)??'UNKNOWN'
  }):[];
  return {schema:'play12.bricks.primary/1',hand:ctx.hand,routeId:ctx.route.id,structureIds:sequence.map(s=>s.id),
    decisions:ctx.decisions,specializedLinks:[...ctx.specializedLinks],
    rules,specialExecution,dynamicCenters:[...ctx.dynamicCenters],arpInterfaces:ctx.arpInterfaces,
    attacks:[...ctx.notes.values()].map(n=>{
      const s=ctx.byStructure.get(n.id);
      return {id:n.id,key:n.pitch,onset:n.time,end:n.end,duration:n.end-n.time,hand:ctx.hand,line:n.line,
        group:n.group,sourceIds:n.sourceIds,brickId:n.brick?.id,positionCenter:n.brick?.c,structureId:s.id,type:s.type,
        ...(ctx.assigned.get(n.id)??{finger:null,zone:null,...status.get(n.id)})};
    }),elapsedMs:performance.now()-start};
}

export function auditPrimaryFingering({ms,transitions,physical,primary,selections={}}) {
  const start=performance.now();
  const ctx=makePrimaryContext(ms,transitions,physical,primary.rules??{});
  ctx.dynamicCenters=new Map(primary.dynamicCenters??[]);
  ctx.specializedLinks=new Set(primary.specializedLinks);
  for(const n of primary.attacks)if(n.finger!=null)ctx.assigned.set(n.id,n);
  for(const [id,s] of Object.entries(ctx.route.candidates)){
    if(primary.structureIds.includes(id))for(const attackId of s.attackIds)ctx.byStructure.set(attackId,s);
  }
  const groups=primary.specialExecution??[];
  const requested=groups.flatMap(s=>s.options.filter(o=>o.id===selections[s.structureId]&&o.state==='VERIFIED'));
  const overlay=new Map(ctx.assigned);
  for(const option of requested)for(const a of option.attacks)overlay.set(a.id,a);
  const selectionChecks=new Map(requested.map(o=>[o.id,
    specialVerification({...ctx,assigned:overlay},o.attacks,o.evidence.pair)]));
  const validOptions=requested.filter(o=>selectionChecks.get(o.id).ok&&!selectionChecks.get(o.id).pending.length);
  const chosen=validOptions.length===requested.length?validOptions:[];
  const selected=new Map(chosen.flatMap(o=>o.attacks.map(a=>[a.id,a.finger])));
  const waiting=new Set(groups.filter(g=>g.status!=='SPECIAL_UNAVAILABLE').flatMap(g=>g.attackIds)
    .filter(id=>!selected.has(id)));
  const selectionResults=groups.map(s=>{
    const id=selections[s.structureId]??null;
    const applied=chosen.some(o=>o.id===id);
    return {structureId:s.structureId,requested:id,status:applied?'SPECIAL_SELECTED':s.status,
      ...(id&&!applied?{selectionRejected:'UNVERIFIED_OR_INCOMPATIBLE_SELECTION_SET',check:selectionChecks.get(id)}:{})};
  });
  const findings=[];
  const log=(category,rule,ids,data={})=>findings.push({category,rule,hand:primary.hand,routeId:primary.routeId,
    attackIds:[...new Set(ids)],actual:data});
  for(const n of primary.attacks){
    if(n.finger==null){
      log(n.kind==='SPECIAL_EXECUTION'?'SPECIAL_EXECUTION':'UNASSIGNED','§35',[n.id],
        {reason:n.reason,failureCodes:n.failureCodes,decision:n.decision,brickId:n.brickId,structureId:n.structureId});
      continue;
    }
    const center=n.type==='MS07'?ctx.dynamicCenters.get(n.group)??n.positionCenter:n.positionCenter;
    const failure=attackReach(ctx,ctx.notes.get(n.id),n.finger,new Map(),center);
    if(failure&&!failure.deferred)log('PHYSICAL','F01',[n.id],
      {key:n.key,finger:n.finger,center,model:physical.describeReach?.(center,n.key,n.finger)});
  }
  const auditPoses=[];
  for(const [i,notes] of ctx.groupActive.entries()){
    const active=notes.flatMap(note=>ctx.assigned.has(note.id)?[{note,finger:ctx.assigned.get(note.id).finger}]:[]);
    if(!active.length)continue;
    const p=primaryBoundPose(ctx,i,new Map());
    auditPoses.push(p);
    if(!p.ok)log('PHYSICAL',p.reasons.some(r=>r.code==='BEGINNER_OCTAVE_REQUIRED')?'§37 F03':'F02–F03',
      active.map(a=>a.note.id),{group:i,reasons:p.reasons});
    else if(p.zone==='YELLOW')log('COMFORT','§16 П3',active.map(a=>a.note.id),{group:i,zone:p.zone,expected:'GREEN_PREFERRED'});
  }
  for(const failure of heldTrajectoryFailures(auditPoses))log('PHYSICAL','F03',failure.support.map(s=>s.attackId),failure);
  for(const id of primary.structureIds){
    const s=ctx.route.candidates[id];
    const notes=s.attackIds.map(id=>ctx.assigned.get(id)).filter(Boolean);
    const nested=(s.nested??[]).map(k=>ctx.route.candidates[k]);
    for(const group of [...nested,...(s.type==='MS01'?[s]:[])])if(new Set(group.attackIds.map(a=>ctx.assigned.get(a)?.finger).filter(Boolean)).size>1)
      log('PEDAGOGY','MS01_REPEATS_DIFFER',group.attackIds);
    if(['MS05','MS06','MS08','MS10','MS11'].includes(s.type) && notes.some(n=>
      notes.some(o=>o.key===n.key&&o.finger!==n.finger)))log('PEDAGOGY','STABLE_KEY_FINGER_VIOLATION',s.attackIds);
    if(s.type==='MS11'&&notes.length){
      const low=Math.min(...notes.map(n=>n.key));
      const expected=primary.hand==='R'?[1,5]:[5,1];
      if(notes.some(n=>n.finger!==expected[n.key===low?0:1]))log('PEDAGOGY','OCTAVE_BEGINNER_PAIR_VIOLATION',s.attackIds,
        {expected,assigned:notes.map(n=>[n.key,n.finger])});
    }
    for(const d of primary.decisions.filter(d=>d.structureId===id&&d.chosen)){
      const {chosen}=d;
      if(chosen.source.endsWith('_LIBRARY')&&chosen.bindings.some(([n,f])=>ctx.assigned.get(n)?.finger!==f))
        log('PEDAGOGY','LIBRARY_BINDINGS_DIFFER',d.attackIds,{expected:chosen.bindings});
      if(chosen.tier>0&&d.attempts.some(a=>a.p.tier<chosen.tier&&a.check.ok))
        log('PEDAGOGY','LIBRARY_PRIORITY_VIOLATION',d.attackIds,{chosen:chosen.source});
      if(chosen.source==='ADJACENT_FINGERS'){
        const groups=candidateElements(s,ctx);
        const fs=groups.map(g=>ctx.assigned.get(g[0].id)?.finger);
        if(fs.some((f,i)=>i&&f!=null&&fs[i-1]!=null&&Math.abs(f-fs[i-1])!==1))
          log('PEDAGOGY','ADJACENT_SEQUENCE_VIOLATION',d.attackIds,{expected:1,fingers:fs});
      }
    }
  }
  const boundaryChecks=ctx.transitionRoute.boundaries.map(b=>{
    const check=boundaryAudit(ctx,b,selected,waiting,new Set(selected.keys()));
    if(!check.category.startsWith('CONFIRMED'))log('TRANSITION','§§16–17',
      [...b.outgoingAttacks,...b.incomingAttacks,...b.holds.map(h=>({id:h.attackId}))].map(n=>n.id),
      {...check,boundaryId:b.id});
    return check;
  });
  const arpInterfaces=(primary.arpInterfaces??[]).map(pair=>arpInterfaceCheck(ctx,pair,new Map()));
  for(const check of arpInterfaces)if(check.state==='UNVERIFIED')log('TRANSITION','MS07_INTERFACE',check.attackIds,check);
  const named=new Map(primary.attacks.map(n=>[n.id,n]));
  const diagnostics=findings.map(f=>({...f,attacks:f.attackIds.map(id=>{
    const {key,finger,onset,end,brickId,structureId}=named.get(id);
    return {id,key,finger,onset,end,brickId,structureId};
  })}));
  const byCategory=Object.fromEntries(['PHYSICAL','PEDAGOGY','COMFORT','UNASSIGNED','SPECIAL_EXECUTION','TRANSITION'].map(category=>{
    const rows=findings.filter(f=>f.category===category);
    return [category,{findings:rows.length,attacks:new Set(rows.flatMap(f=>f.attackIds)).size}];
  }));
  const allocated=primary.attacks.filter(a=>a.finger!=null);
  const total=primary.attacks.length;
  const count=fn=>Object.fromEntries([...new Set(allocated.map(fn))].map(k=>[k,allocated.filter(a=>fn(a)===k).length]));
  const problemAttacks=new Set(findings.flatMap(f=>f.attackIds)).size;
  const libraryAttacks=allocated.filter(n=>n.source?.endsWith('_LIBRARY')).length;
  const boundaryCategories=Object.fromEntries(['CONFIRMED_STANDARD','CONFIRMED_SPECIAL','AWAITING_ADAPTATION',
    'UNCHECKABLE_MISSING_ASSIGNMENT','INCOMPATIBLE','UNCHECKABLE_UNVERIFIED'].map(category=>
    [category,boundaryChecks.filter(b=>b.category===category).length]));
  return {schema:'play12.bricks.primary-audit/1',mode:'READ_ONLY',findings:diagnostics,boundaryChecks,boundaryCategories,
    legacyProblemBoundaries:boundaryChecks.filter(b=>b.state!=='APPLICABLE').length,
    arpInterfaces,selectionResults,
    summary:{total,assigned:allocated.length,unassigned:total-allocated.length,coverage:total?allocated.length/total:0,
      byStructure:count(a=>a.type),byFinger:count(a=>a.finger),byZone:count(a=>a.zone),
      bySource:count(a=>a.source??'UNKNOWN'),library:libraryAttacks,
      individual:allocated.filter(n=>n.source?.startsWith('INDIVIDUAL_')).length,
      centralShare:allocated.length?allocated.filter(n=>centralFinger(n.finger)).length/allocated.length:0,
      problemAttacks,problemShare:total?problemAttacks/total:0,byCategory},elapsedMs:performance.now()-start};
}
