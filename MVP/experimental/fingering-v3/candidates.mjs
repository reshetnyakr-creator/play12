import {lookupInterval,intervalPair} from '../fingering-v2/libraries.mjs';
import {assessPose} from '../fingering-v2/model.mjs';

const fingers=[1,2,3,4,5];
const ranks={RELAXED:0,COMFORTABLE:0,PRACTICAL:1,UNKNOWN:2,OUT_OF_RANGE:3};

export function generators(map) {
  const index=new Map();
  for(const brick of map.bricks)brick.attackIds.forEach((id,i)=>index.set(id,{brick,i}));
  return index;
}

function neighbor(prior,n,finger) {
  const interval=n.key-prior.key;
  return Math.abs(interval)>2||finger===prior.finger+Math.sign(interval)*(n.hand==='L'?-1:1);
}

function obey(brick,lane,n,finger,state,position,options,template) {
  if(options.ablations?.generators===false)return true;
  const prior=lane?.last;
  if(brick.type==='MS14') {
    if(brick.notes.every(note=>note.lock!=null))return true;
    const lower=n.id===brick.notes[0].id;
    return finger===(lower===(n.hand==='R')?1:5);
  }
  if(!prior||template)return true;
  if(brick.type==='MS06') {
    const fixed=lane.mapping[n.key];
    if(fixed!=null)return fixed===finger;
    if(Object.values(lane.mapping).includes(finger))return false;
    const form=Object.entries(lane.mapping).map(([key,f])=>({key:Number(key),finger:f}));
    return !assessPose(n.hand,[...form,{key:n.key,finger}],options.handProfile).reason;
  }
  const same=n.key===prior.key;
  if(brick.type==='MS01'||same&&['MS02','MS03','MS04','MS11'].includes(brick.type))
    return finger===prior.finger;
  if(brick.type==='MS08') {
    const old=lane.mapping[n.key];
    if(old!=null)return finger===old;
    if(Math.abs(n.key-prior.key)<=2)return neighbor(prior,n,finger);
    return finger!==prior.finger;
  }
  if(['MS02','MS03','MS04','MS11'].includes(brick.type)&&!neighbor(prior,n,finger)) {
    // A map boundary admits a transition, still subject to the measured
    // transition contract. The boundary itself cannot establish feasibility.
    return state.position?.id!==position.id;
  }
  return true;
}

function planChoices({brick,i},lane,n,frame) {
  if(lane?.template)return [{finger:lane.template.fingers[i],template:lane.template}];
  const prepared=new Set(brick.preparedPlans?.filter(p=>!lane?.last||p.fingers[i-1]===lane.last.finger)
    .map(p=>p.fingers[i])??[]);
  const ranked=[...fingers].sort((a,b)=>{
    const z=f=>frame.maps.find(row=>row.finger===f)?.entries.find(entry=>entry.key===n.key)?.zone;
    return (ranks[z(a)]??2)-(ranks[z(b)]??2)||Number(prepared.has(b))-Number(prepared.has(a))||a-b;
  });
  const open=(n.lock!=null?[n.lock]:ranked).map(finger=>({finger,template:null}));
  if(i!==0)return open;
  return [...brick.templates.map(template=>({finger:template.fingers[0],template})),...open];
}

export function* placements(layer,index,state,held,position,pre,options,blocked,diagnostic) {
  const used=new Set(held.map(n=>n.finger));
  const keys=new Set(held.map(n=>n.key));
  function* visit(at,records,lanes) {
    if(at===layer.length) {
      yield {records,lanes};
      return;
    }
    const n=layer[at];
    const slot=index.get(n.id);
    const {brick,i}=slot;
    const lane=lanes.get(brick.id);
    if(blocked.has(n.id)) {
      yield* visit(at+1,[...records,{...n,finger:null,reason:blocked.get(n.id)}],lanes);
      return;
    }
    const choices=planChoices(slot,lane,n,pre);
    for(const {finger,template} of choices) {
      const locked=n.lock!=null&&n.lock!==finger;
      const occupied=used.has(finger)||keys.has(n.key);
      const future=options.repeatDomains?.get(n.id);
      const forced=options.diagnosticRequired?.has(n.id)&&options.diagnosticRequired.get(n.id)!==finger;
      const zone=pre.maps.find(row=>row.finger===finger)?.entries.find(entry=>entry.key===n.key);
      const requiredMove=['ACTIVE_CONTACT','MANUAL_ASSIGNMENT'].includes(zone?.reason);
      const rule=obey(brick,lane,n,finger,state,position,options,template);
      if(locked||occupied||forced||requiredMove||!rule||future&&!future.includes(finger)) {
        diagnostic(n.id,finger,locked?'LOCK_CONFLICT':occupied?'ACTIVE_CONTACT_CONFLICT':forced?'DIAGNOSTIC_CONSTRAINT':
          !rule?'BRICK_RULE':future&&!future.includes(finger)?'FE10_FUTURE_CONSTRAINT':zone.reason,template?.id);
        continue;
      }
      const item={...n,finger,template,brickId:brick.id};
      const mapped={...lane?.mapping,[n.key]:finger};
      const following=new Map(lanes);
      if(i===brick.notes.length-1)following.delete(brick.id);
      else following.set(brick.id,{last:item,mapping:mapped,template});
      used.add(finger);
      keys.add(n.key);
      yield* visit(at+1,[...records,item],following);
      used.delete(finger);
      keys.delete(n.key);
    }
    if(options.allowPartial)yield* visit(at+1,[...records,{...n,brickId:brick.id,finger:null,reason:'NO_RETAINED_CONTINUATION'}],lanes);
  }
  yield* visit(0,[],state.lanes);
}

export function intervalEvidence(hand,picked,state,layerType) {
  if(picked.length===2&&['MS13','MS14'].includes(layerType)) {
    const [lo,hi]=picked;
    const row=lookupInterval(hand,lo.key,hi.key,'static',lo.finger,hi.finger)[0];
    return row?{kind:'INTERVAL_EXPERIMENTAL',mode:'static',rowId:row.provenance?.rowId??row.id,rank:row.rank??null}:null;
  }
  if(picked.length!==1||!state.last||!['MS08','MS10','MS11'].includes(layerType))return null;
  const [lo,hi]=[state.last,picked[0]].sort((a,b)=>a.key-b.key);
  if(lo.key===hi.key)return null;
  const row=intervalPair(hand,lo.key,hi.key,picked[0].key>state.last.key?'up':'down',lo.finger,hi.finger);
  return row?{kind:'INTERVAL_EXPERIMENTAL',mode:'sequential',rowId:row.provenance?.rowId??row.id,rank:row.rank??null}:null;
}
