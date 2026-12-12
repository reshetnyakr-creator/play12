import {assessDfrLayer,makeHandState,pairEvidence} from './dfr.mjs';
import {assessPose} from './model.mjs';

const fingers=[1,2,3,4,5];
const zoneOrder=['RELAXED','COMFORTABLE','PRACTICAL'];
const known=zone=>zoneOrder.includes(zone);
const keyOf=shape=>shape.map(n=>[n.key,n.finger]).sort((a,b)=>a[0]-b[0]).map(pair=>pair.join(':')).join(',');
function compatible(hand,profile,shape,target) {
  return !shape.some(n=>n.key===target.key||n.finger===target.finger||
    (n.key-target.key)*(n.finger-target.finger)*(hand==='L'?-1:1)<0) &&
    !pairEvidence(profile,hand,shape,target).some(fact=>fact.zone==='FORBIDDEN');
}

// Hard contacts are shared by all alternatives; spatial predictions never
// become physical contacts. Two TR families may legitimately share an exit.
export function targetHypotheses({family,from,active,hand,profile,measured}) {
  const hypotheses=[];
  const seen=new Set();
  function add(kind,proposed) {
    const key=keyOf(proposed);
    if(seen.has(key)) return;
    seen.add(key);
    hypotheses.push({id:key,kind,shape:proposed});
  }
  if(measured&&active.every(n=>measured.some(m=>m.finger===n.finger&&m.key===n.key))&&
      !assessPose(hand,measured,profile).reason) add('MEASURED',measured);
  const anchor=active.at(-1);
  if(!anchor) return hypotheses;
  add('CONTACTS_WITH_FREE_FINGERS_UNLOCATED',active);
  let at;
  if(family==='TR01') at=from.find(note=>note.finger===anchor.finger);
  if(family==='TR01'&&at) {
    const shifted=from.map(note=>({...note,key:note.key+anchor.key-at.key}));
    const relocation=active.slice();
    for(const n of shifted) if(n.key>=21&&n.key<=108&&compatible(hand,profile,relocation,n))
      relocation.push(n);
    add('TRANSLATED_FORM',relocation);
  }
  if(family==='TR02'||family==='TR03'||family==='DIRECT') {
    const retained=active.slice();
    for(const n of from) if(compatible(hand,profile,retained,n)) retained.push(n);
    add(family==='TR03'?'POST_CROSSING_COMPATIBLE_LANDMARKS':'RETAINED_LANDMARKS',retained);
  }
  return hypotheses;
}

function zoneOf(facts) {
  if (!facts.length||facts.some(fact=>!known(fact.zone))) return 'UNKNOWN';
  return facts.reduce((zone,fact)=>zoneOrder.indexOf(fact.zone)>zoneOrder.indexOf(zone)?fact.zone:zone,'RELAXED');
}

export function compareDfrRoutes(a,b) {
  if(a?.status==='REJECTED') return 'REJECTED';
  if(!a?.goals?.length||a.status==='INCOMPLETE'||b?.status==='INCOMPLETE'||
      a.goals.join('|')!==b?.goals?.join('|')) return 'INCOMPARABLE';
  const dominant=(left,right)=>{
    if(left.steps.length!==right.steps.length||left.steps.length!==a.goals.length) return false;
    const deltas=[];
    for(let i=0;i<left.steps.length;i++) {
      const l=left.steps[i], r=right.steps[i];
      const identicalPair=l.pairs.length===r.pairs.length&&l.pairs.every((fact,j)=>{
        const other=r.pairs[j];
        return fact.zone===other.zone&&String(fact.low)===String(other.low)&&String(fact.high)===String(other.high);
      });
      const sameUnmeasured=l.zone===r.zone&&l.finger===r.finger&&identicalPair;
      if((!known(l.zone)||!known(r.zone))&&!sameUnmeasured) return false;
      deltas.push(Number(l.reposition)-Number(r.reposition));
      if(known(l.zone)&&known(r.zone)) deltas.push(zoneOrder.indexOf(l.zone)-zoneOrder.indexOf(r.zone));
    }
    return deltas.every(x=>x<=0)&&deltas.some(x=>x<0);
  };
  if(a.paths.length&&b.paths.length&&a.paths.some(l=>b.paths.every(r=>dominant(l,r)))) {
    return a.certainty==='CONFIRMED'&&b.certainty==='CONFIRMED'?'CONFIRMED_PREFERENCE':'PROVISIONAL_PREFERENCE';
  }
  if(a.paths.length&&b.paths.length&&a.paths.every(l=>b.paths.some(r=>l.steps.every((s,i)=>
    s.zone===r.steps[i]?.zone&&s.reposition===r.steps[i]?.reposition&&
    (known(s.zone)||s.finger===r.steps[i]?.finger))))) return 'COMPARABLE';
  return 'INCOMPARABLE';
}

export function planDfrEvidence(initial,plan,profile) {
  let state=initial;
  const goals=[],steps=[];
  for(const move of plan) {
    if(move.picked.length!==1) return null;
    const note=move.picked[0];
    const held=state.active.filter(n=>n.end.cmp(note.start)>0);
    const anchors=held.length?held:state.last&&state.last.key!==note.key&&state.last.finger!==note.finger?[state.last]:[];
    const pairs=pairEvidence(profile,note.hand,anchors,note);
    const reposition=Boolean(move.motion.change||move.motion.selected);
    goals.push(note.id);
    steps.push({attack:note.id,finger:String(note.finger),pairs,reposition,
      zone:reposition&&!held.length?'UNKNOWN':zoneOf(pairs)});
    state=move.position;
  }
  return {status:'REACHED',certainty:'CONDITIONAL',goals,paths:[{steps}]};
}

export function compareDfrTransitions(left,right,skills={}) {
  if(left.applicability==='FAIL'||left.dfr?.status==='FAIL') return 'REJECTED';
  if(right.applicability==='PASS'&&left.applicability!=='PASS'||
      skills[right.TR]===true&&skills[left.TR]!==true) return 'INCOMPARABLE';
  const a=left.dfr?.targets??[], b=right.dfr?.targets??[];
  const observedA=a.find(t=>t.kind==='MEASURED'), observedB=b.find(t=>t.kind==='MEASURED');
  const witnesses=observedA&&observedB?[observedA]:a.slice(0,1);
  const peers=observedA&&observedB?[observedB]:b.filter(t=>t.kind!=='MEASURED');
  if(!witnesses.length||!peers.length) return 'INCOMPARABLE';
  const comparisons=peers.map(other=>compareDfrRoutes(witnesses[0].L4,other.L4));
  if(comparisons.every(x=>x==='COMPARABLE')) return 'COMPARABLE';
  if(comparisons.every(x=>x==='CONFIRMED_PREFERENCE')&&
      left.dfr.status==='PASS'&&right.dfr.status==='PASS') return 'CONFIRMED_PREFERENCE';
  if(comparisons.every(x=>x==='CONFIRMED_PREFERENCE'||x==='PROVISIONAL_PREFERENCE')) return 'PROVISIONAL_PREFERENCE';
  return 'INCOMPARABLE';
}

// bounded look-ahead. Logical release never fixes the thumb to a key.
// Current sounding contacts, the immediately completed note and the shape
// hypothesis serve different purposes and are kept separate.
export function forecastEvidence({hand,profile,initial,goals,bindings=new Map(),maxChecks=150,summarize=false}) {
  const ids=goals.map(layer=>layer.map(n=>n.id).join('+'));
  let checked=0,incomplete=false;
  const paths=[];
  const retained=(steps,confirmed)=>{
    const key=steps.map(s=>s.zone+':'+Number(s.reposition)+(s.zone==='UNKNOWN'?':'+s.finger:'')).join('|');
    if (!paths.some(p=>p.key===key)) paths.push({key,steps,confirmed});
  };
  function visit(state,index,steps,confirmed,patterns) {
    if(index===goals.length){retained(steps,confirmed);return;}
    const layer=goals[index];
    const held=state.active.filter(n=>n.end.cmp(layer[0].start)>0);
    if (layer.some(n=>held.some(h=>h.key===n.key))) return;
    function place(picked) {
      if(incomplete) return;
      if(picked.length<layer.length) {
        const note=layer[picked.length];
        for(const finger of note.lock==null?fingers:[note.lock]){
          if (held.some(n=>n.finger===finger)||picked.some(n=>n.finger===finger)) continue;
          place([...picked,{...note,finger}]);
        }
        return;
      }
      if(checked===maxChecks){incomplete=true;return;}
      checked++;
      const id=layer[0].repeatPhase;
      const signature=picked.map(n=>n.finger).join('');
      if(id&&patterns.has(id)&&patterns.get(id)!==signature) return;
      const active=[...held,...picked];
      if(assessPose(hand,active,profile).reason) return;
      const reference=held.length?held:state.last?[state.last]:[];
      const shape=state.shape??state.active;
      const reposition=picked.some(n=>shape.some(s=>s.finger===n.finger&&s.key!==n.key||
        s.finger!==n.finger&&s.key===n.key)||
        reference.some(s=>(n.key-s.key)*(n.finger-s.finger)*(hand==='L'?-1:1)<0));
      const facts=picked.flatMap((n,i)=>pairEvidence(profile,hand,
        [...reference,...picked.slice(0,i)].filter(a=>a.key!==n.key&&a.finger!==n.finger),n));
      if(held.length&&facts.some(fact=>fact.zone==='FORBIDDEN')) return;
      // An earlier released anchor may be left by a move, but it cannot certify
      // that move or constitute a physical veto on the new target.
      const adaptation=reposition&&profile?.assessAdaptation?.({hand,at:layer[0].start,from:shape,held,
        contacts:active,target:picked[0]});
      const zone=zoneOf(reposition&&adaptation!=='PASS'?facts.filter(fact=>held.some(h=>h.key===fact.low[0]||h.key===fact.high[0])):facts);
      const handState=summarize?null:makeHandState({hand,profile,at:layer[0].start,shape,active:held});
      const assessment=handState?assessDfrLayer(handState,picked):null;
      const whole=profile?.assessPose?.({hand,at:layer[0].start,contacts:active,held});
      if(whole==='FORBIDDEN') return;
      const l2=whole==null?'UNKNOWN':whole;
      const detail={attack:ids[index],finger:signature,zone,pairs:facts,reposition,
        ...(!summarize?{L2:{status:l2,targets:assessment?.entries??[]}}:{})};
      const nextShape=reposition?active:shape.filter(s=>!active.some(a=>a.key===s.key||a.finger===s.finger)).concat(active);
      visit({active,shape:nextShape,last:picked.at(-1)},index+1,[...steps,detail],
        confirmed&&assessment?.status==='PASS'&&!reposition,
        id&&!patterns.has(id)?new Map([...patterns,[id,signature]]):patterns);
    }
    place([]);
  }
  if(ids.length) visit(initial,0,[],true,bindings);
  const certainty=paths.some(p=>p.confirmed)?'CONFIRMED':'CONDITIONAL';
  return {status:incomplete?'INCOMPLETE':paths.length?'REACHED':'UNRESOLVED',
    certainty,source:'SEQUENTIAL_PROFILE_AND_CONTACTS',reason:incomplete?'LOOKAHEAD_CAP':
      paths.length?(certainty==='CONDITIONAL'?'WHOLE_HAND_OR_MOVEMENT_UNMEASURED':null):'NO_WITNESS_IN_LOCAL_MODEL',
    checked,goals:ids,paths};
}
