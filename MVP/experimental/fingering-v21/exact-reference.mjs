import {assessDfrLayer,makeHandState} from '../fingering-v2/dfr.mjs';
import {assessPose,isFinger} from '../fingering-v2/model.mjs';
import {automaticOctaveViolation,movementEvidence} from '../fingering-v2/movement-evidence.mjs';
import {positionAndTransition} from '../fingering-v2/search.mjs';
import {layersFor,patternsFor} from '../fingering-v2/structures.mjs';
import {contextualBeginnerTransitions} from './engine.mjs';
import {experimentalProfile} from './profile.mjs';

// Deliberately generate the Cartesian product, including physically impossible
// tuples. The ordinary generator's slot, lock and library prefilters are absent.
function* assignments(layer,required,allowPartial,offset=0,prefix=[]) {
  if (offset===layer.length) { yield prefix; return; }
  const note=layer[offset];
  const domain=required.has(note.id)?[required.get(note.id)]:[1,2,3,4,5];
  if (allowPartial && !required.has(note.id)) domain.push(null);
  for (const finger of domain)
    yield* assignments(layer,required,allowPartial,offset+1,[...prefix,{...note,finger}]);
}

function evaluateMove(state,records,held,layer,options) {
  if (records.some(n=>n.lock!=null&&n.lock!==n.finger))
    return {reason:'LOCK_CONFLICT',kind:'MUSICAL'};
  if (records.some(n=>n.finger!=null&&options.blocked.has(n.id)))
    return {reason:'BLOCKED_ATTACK',kind:'MUSICAL'};
  const picked=records.filter(n=>n.finger!=null);
  if (picked.some(n=>options.futureLocks.some(lock=>lock.start.cmp(n.start)>0 &&
    lock.start.cmp(n.end)<0 && (lock.key===n.key||lock.lock===n.finger))))
    return {reason:'FUTURE_LOCK_CONFLICT',kind:'MUSICAL'};
  const active=[...held,...picked];
  const physical=assessPose(layer[0].hand,active,options.handProfile);
  if (physical.reason) return {reason:physical.reason,kind:'PHYSICAL'};
  if (options.octavePolicy==='legacy-pair-gate'&&automaticOctaveViolation(layer[0].hand,active))
    return {reason:'BEGINNER_OCTAVE_FINGERING_VIOLATION',kind:'POLICY'};
  // A caller can supply a verified library edge licensing a template-specific
  // transition. It never controls which finger tuples are generated.
  const library=Boolean(options.libraryEdge?.(state,records));
  const motion=positionAndTransition(state,picked,held,layer,layer[0].hand,{...options,library});
  if (motion.reason==='TRANSITION_UNMODELLED')
    return {motion:{...motion,unknown:1},physical,active,picked};
  if (motion.reason) return {reason:motion.reason,kind:motion.unresolved?'UNVERIFIED':'TRANSITION',
    transitions:motion.transitions};
  return {motion,physical,active,picked};
}

// Canonical contacts of a single hand, ordered by the production layer
// definition. The caller supplies boundary obligations outside the window.
// Shapes evolve by the published position reducer, with all applicable
// transition labels enumerated. No measured continuum or TR06 is implied.
export function exactReferenceSearch(contacts,{
  initial={},exit={},required=new Map(),blocked=new Map(),patternsForWindow,
  handProfile=experimentalProfile,evaluateTransition=contextualBeginnerTransitions,
  secondsBetween,skillProfile,libraryEdge,externalLocks=[],dfr=false,functionalDfr=false,allowPartial=false,octavePolicy='profile',maxChecks=200000,transitionFilter,onRoute,onReject
}={}) {
  if (!Number.isSafeInteger(maxChecks)||maxChecks<1) throw Error('Invalid exact search budget');
  if ([...required.values()].some(f=>!isFinger(f))) throw Error('Invalid required fingering');
  const layers=layersFor(contacts);
  const hands=new Set([...contacts,...(initial.active??[]),...(initial.shape??[])].map(n=>n.hand));
  if (hands.size>1) throw Error('Exact reference requires a single hand');
  const patterns=(patternsForWindow??patternsFor)(layers);
  const futureLocks=[...contacts.filter(n=>n.lock!=null&&!blocked.has(n.id)),...externalLocks];
  const options={blocked,futureLocks,handProfile,evaluateTransition,secondsBetween,skillProfile,libraryEdge,
    octavePolicy,dfr,functionalDfr,dfrReference:dfr,mode:'experimental',positionContinuity:true};
  let checked=0,completed=true;
  const rejections={},rejectionKinds={},routes={PASS:0,UNKNOWN:0},firstByStart={};
  function reject(at,reason,kind,route,records,transitions) {
    rejections[reason]=(rejections[reason]??0)+1;
    rejectionKinds[kind]=(rejectionKinds[kind]??0)+1;
    onReject?.({at,reason,kind,path:route,records,transitions});
  }
  function visit(index,state,path,uncertain) {
    if (index===layers.length) {
      const active=exit.at?state.active.filter(n=>n.end.cmp(exit.at)>0):state.active;
      if (exit.active && (active.length!==exit.active.size||active.some(n=>exit.active.get(n.id)!==n.finger)) ||
          exit.repeats && [...exit.repeats].some(([key,value])=>state.patterns.get(key)!==value) ||
          exit.accept && !exit.accept({...state,active})) {
        reject(index,'EXIT_OBLIGATION','MUSICAL',path);
        return;
      }
      const status=uncertain?'UNKNOWN':'PASS';
      routes[status]++;
      const signature=path[0]?.assignments.map(n=>n.finger??0).join('')??'';
      firstByStart[signature]=(firstByStart[signature]??0)+1;
      onRoute?.({status,path,state:{...state,active}});
      return;
    }
    const layer=layers[index];
    const held=state.active.filter(n=>n.end.cmp(layer[0].start)>0);
    const pattern=patterns.get(index);
    const key=pattern&&pattern.key+'#'+pattern.phase;
    for (const records of assignments(layer,required,allowPartial)) {
      if (!completed) return;
      if (checked===maxChecks) {completed=false;return;}
      checked++;
      const signature=records.map(n=>n.finger??0).join('');
      if (key&&state.patterns.has(key)&&state.patterns.get(key)!==signature) {
        reject(index,'FE10_CONFLICT','MUSICAL',path,records);
        continue;
      }
      const dfrGoals=functionalDfr?layers.slice(index+1,index+3).map((row,i)=>{
        const phase=patterns.get(index+i+1);
        return row.map(n=>({...n,repeatPhase:phase?phase.key+'#'+phase.phase:null}));
      }):null;
      const result=evaluateMove(state,records,held,layer,functionalDfr?{...options,dfrGoals}:options);
      if (result.reason) {
        reject(index,result.reason,result.kind,path,records,result.transitions);
        continue;
      }
      const {motion,physical,active,picked}=result;
      const bindings=new Map(state.patterns);
      if (key) bindings.set(key,signature);
      const choices=motion.transitions.filter(t=>t.eligible!==false&&['PASS','UNKNOWN'].includes(t.applicability));
      const dfrEvidence=dfr?assessDfrLayer(makeHandState({hand:layer[0].hand,at:layer[0].start,shape:state.shape,
        active:held,last:state.last,profile:handProfile}),picked):null;
      const quality=movementEvidence(layer[0].hand,state,picked,held,motion.shape,handProfile);
      const variants=(choices.length?choices:[null]).filter(t=>!transitionFilter||transitionFilter(t,index));
      if (!variants.length) reject(index,'TRANSITION_FILTER','DIAGNOSTIC',path,records,motion.transitions);
      for (const transition of variants) {
        const unverified=Boolean(physical.unknown||motion.fit.status==='UNKNOWN'||transition?.applicability==='UNKNOWN'||
          (!transition&&motion.unknown)||functionalDfr&&dfrEvidence?.status!=='PASS');
        visit(index+1,{active,shape:motion.shape,reach:motion.reach,
          last:picked.at(-1)??state.last,patterns:bindings},[...path,{
          at:String(layer[0].start),assignments:records.map(({id,finger})=>({id,finger})),transition,
          status:unverified||dfr&&transition?.dfr?.status==='UNKNOWN'?'UNKNOWN':'PASS',physical,quality,...(dfr?{dfr:dfrEvidence}:{})
        }],uncertain||unverified);
        if (!completed) return;
      }
    }
  }
  visit(0,{active:[],shape:[],...initial,patterns:new Map(initial.patterns)},[],Boolean(initial.unknown));
  return {status:completed?'COMPLETE':'INCOMPLETE',checked,routes,firstByStart,rejections,rejectionKinds,
    layers:layers.length,requiredAttacks:contacts.length,allowPartial,octavePolicy};
}
