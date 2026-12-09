import {calculateExperimental} from '../fingering-v2/adapter.mjs';
import {searchHand} from '../fingering-v2/search.mjs';
import {evaluateTransition} from '../fingering-v2/model.mjs';
import manifest from '../fingering-v2/data/manifest.json' with {type:'json'};
import {recognize} from './recognition.mjs';
import {experimentalProfile, profileInfo, fingerPotential} from './profile.mjs';

export const VERSION='2.1.1-experimental';
export const PROFILE='experimental-v21';
const deferred=['TR06','PEDAL_PLANNING','COMPLEX_ORNAMENTS','HAND_CROSSING','SKILL_BANK','ANTICIPATORY_HAND_STATE'];
const verdict={UNSUPPORTED:'NOT_EVALUATED'};
export function beginnerTransitions(from,to,contacts,time,context) {
  return evaluateTransition(from,to,contacts,time,context).map(t=>{
    let reason;
    if(t.TR==='TR04') reason='BEGINNER_EXCLUDED';
    if(t.TR==='TR06') return {...t,applicability:'NOT_EVALUATED',reasons:['DEFERRED_TR06']};
    if(t.TR==='TR03'&&(!context.library||![from.contact.finger,to.contact.finger].includes(1)))
      reason='BEGINNER_LIBRARY_THUMB_REQUIRED';
    if(t.TR==='TR05'&&t.applicability!=='FAIL'&&
        (t.applicability!=='PASS'||t.evidence?.prepares!==true||t.evidence?.simplifies!==true))
      return {...t,eligible:false,applicability:'UNKNOWN',reasons:[...t.reasons,'TR05_PREPARATION_NOT_ESTABLISHED']};
    return reason ? {...t,applicability:'FAIL',reasons:[...t.reasons,reason]} : t;
  }).map(t=>({...t,applicability:verdict[t.applicability]??t.applicability}));
}

export function calculateV21(editor,score,locks={},options={}) {
  const started=performance.now();
  const handProfile=options.handProfile??experimentalProfile;
  const run=calculateExperimental(editor,score,locks,{...options,handProfile,
    searchHand,recoverSearch:true,traceLayers:true,exactRepeats:true,structuresFor:layers=>recognize(layers,options.scaleTemplates),evaluateTransition:beginnerTransitions,
    // Preserve locks and library tiers, then completeness and observed discomfort.
    // Remaining equal paths use stable enumeration; no sum of K criteria.
    rank:c=>[c[0],c[1],c[2],c[3],c[5],c[6],c[8]]
  });
  const attacks={}, decisions={}, motorCandidates={}, groups={}, states=[];
  const rawEvents=new Map(editor.events(score).map(n=>[n.id,n]));
  for(const [hand,diagnostic] of Object.entries(run.diagnostics)) {
    const byAttack=new Map();
    for(const c of diagnostic.motorCandidates) {
      motorCandidates[c.id]=c;
      for(const id of c.attackRefs) {
        if(!byAttack.has(id)) byAttack.set(id,[]);
        byAttack.get(id).push(c.id);
      }
    }
    const candidateByLayer=new Map();
    for(const layer of diagnostic.decisionLayers) {
      const stateId=hand+':'+layer.atQ;
      const fingerprints=fingerPotential(hand,layer.priorContacts,handProfile,layer.atQ);
      states.push({id:stateId,hand,fingers:fingerprints,contacts:layer.priorContacts});
      candidateByLayer.set(layer.atQ,{...layer,stateId});
      if(!groups[layer.groupId])groups[layer.groupId]={hand,attackRefs:[],stateRefs:[]};
      groups[layer.groupId].attackRefs.push(...layer.selected.filter(n=>n.finger!=null).map(n=>n.id));
      groups[layer.groupId].stateRefs.push(stateId);
    }
    // Trace layer payloads once per simultaneous action, including MSC checks.
    diagnostic.decisionLayers=[...candidateByLayer.values()];
    for(const c of run.contacts.filter(c=>c.hand===hand)) {
      attacks[c.id]={sourceIds:c.ids,hand,midi:c.key,voice:rawEvents.get(c.id)?.voice??null,
        onsetQ:c.start,releaseQ:c.end,assignment:run.contactAssignments[c.id]??null};
      const layer=candidateByLayer.get(c.start);
      const detail=run.details[c.id];
      decisions[c.id]={motorCandidates:byAttack.get(c.id)??[],stateRef:layer?.stateId??null,
        groupRef:detail?.groupId??null,selected:attacks[c.id].assignment,
        source:detail?.evidence??null,reason:detail?.reasonCode??null,
        physical:layer?(layer.physical.unknown?'UNKNOWN':'PASS'):'NOT_EVALUATED',
        alternatives:layer?'SEE_LAYER_AND_LIBRARY_DECISIONS':'NOT_EVALUATED'};
    }
  }
  run.version=VERSION;
  run.profile={...run.profile,id:PROFILE,version:VERSION};
  run.decisionTrace={schema:'play12.decision-trace/0-draft',version:VERSION,
    commit:options.commit??null,sourceHash:options.sourceHash??null,
    libraries:manifest.libraries,profile:options.handProfile ? {status:'SUPPLIED',version:options.handProfile.version??null} : profileInfo,
    policy:{width:options.beamWidth??32,budgetPerHand:options.maxStates??1000000,
      exactRepeats:'fixed non-overlapping three-layer windows, exact timing and pitches',
      rank:['manual','libraryTier','libraryRank','missing','activeDiscomfort','preparation','unknownTransition'],
      search:options.exhaustive?'exhaustive candidate traversal':'bounded beam with recovery',
      budgetPortions:options.budgetPortions??[],
      unknownTiming:'no universal threshold',skillRatio:'experimental, not a filter'},
    attacks,decisions,motorCandidates,groups,states,
    sourceIssues:Object.fromEntries(Object.entries(run.unassignedReasons).filter(([id])=>!Object.hasOwn(attacks,id))),
    hands:run.diagnostics,deferred,
    summary:{assignedAttacks:Object.values(attacks).filter(a=>a.assignment!=null).length,
      attacks:Object.keys(attacks).length,status:run.search_status}};
  run.elapsed_ms=performance.now()-started;
  return run;
}
