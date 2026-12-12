import {calculateExperimental} from '../fingering-v2/adapter.mjs';
import {searchHand} from '../fingering-v2/search.mjs';
import {evaluateTransition} from '../fingering-v2/model.mjs';
import manifest from '../fingering-v2/data/manifest.json' with {type:'json'};
import {recognize} from './recognition.mjs';
import {experimentalProfile, profileInfo} from './profile.mjs';
import {createDfrTrace} from './dfr-trace.mjs';

export const VERSION='2.1.8-experimental';
export const PROFILE='experimental-v21';
const deferred=['TR06','PEDAL_PLANNING','COMPLEX_ORNAMENTS','HAND_CROSSING','SKILL_BANK','ANTICIPATORY_HAND_STATE'];
const rankingFields=['manual','missing','libraryTier','libraryRank','activeDiscomfort',
  'octaveDeviation','positionalDiscomfort','comfortExtension','sameFingerRelocation',
  'unknownTransition','nextAttackComfortUnconfirmed','positionalUnknown','preparation'];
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

// FE–14: a non-library crossing remains visible as a candidate. A
// confirmed crossing is a fallback only if the move has no simpler route.
export function contextualBeginnerTransitions(from,to,contacts,time,context) {
  const rows=beginnerTransitions(from,to,contacts,time,context);
  if (context.library || ![from.contact.finger,to.contact.finger].includes(1)) return rows;
  const transfers=rows.filter(row=>['TR01','TR02'].includes(row.TR));
  const simple=transfers.some(row=>row.applicability==='PASS');
  const simplerUnresolved=transfers.some(row=>row.applicability==='UNKNOWN');
  const crossing=evaluateTransition(from,to,contacts,time,context).find(row=>row.TR==='TR03');
  if (crossing.applicability==='FAIL') return rows.map(row=>row.TR==='TR03'?crossing:row);
  const variant=to.contact.finger===1?'TR03-A':'TR03-B';
  const eligible=!simple&&!simplerUnresolved&&crossing.applicability==='PASS';
  if (context.dfr) return rows.map(row=>row.TR==='TR03'?{
    ...crossing,variant,eligible:true,policyComparison:'REQUIRED',
    unresolvedAlternatives:transfers.filter(t=>t.applicability==='UNKNOWN').map(t=>t.TR)
  }:row);
  return rows.map(row=>row.TR==='TR03'?{...crossing,variant,eligible,
    reasons:[...crossing.reasons,...(simple?['SIMPLER_TRANSFER_AVAILABLE']:
      simplerUnresolved?['SIMPLER_TRANSFER_UNRESOLVED']:eligible?[]:['NON_LIBRARY_CROSSING_NOT_CONFIRMED'])]}:row);
}

// Older backups can omit fermata data and mark a valid tie start unsupported.
function reimportLegacyFermataTies(editor,score,source) {
  const notes=editor.events(score);
  const legacy=notes.filter(note=>!note.editor_supported && !note.fermata &&
    note.ties?.includes('start') && !note.grace);
  if (!source || !legacy.length) return {score,repaired:[]};
  const hands=new Map();
  for (const part of score.score.parts) for (const measure of part.measures) for (const event of measure.events) {
    if (!event.hand || event.kind!=='note') continue;
    const staff=part.id+':'+event.staff;
    if (hands.has(staff) && hands.get(staff)!==event.hand) return {score,repaired:[]};
    hands.set(staff,event.hand);
  }
  const fresh=editor.importXML(source,Object.fromEntries(hands),score.score.parts.map(part=>part.id));
  const freshNotes=editor.events(fresh);
  const byId=new Map(freshNotes.map(note=>[note.id,note]));
  const match=note=>{
    const incoming=byId.get(note.id);
    return incoming && incoming.hand===note.hand && incoming.pitch?.midi===note.pitch?.midi &&
      incoming.editor_onset_q===note.editor_onset_q && incoming.duration_quarters===note.duration_quarters &&
      incoming.voice===note.voice && incoming.staff===note.staff &&
      JSON.stringify(incoming.ties)===JSON.stringify(note.ties);
  };
  if (freshNotes.length!==notes.length || !notes.every(match)) return {score,repaired:[]};
  const repaired=legacy.filter(note=>byId.get(note.id).editor_supported&&byId.get(note.id).fermata?.length)
    .map(note=>note.id);
  if (!repaired.length) return {score,repaired};
  const repairedIds=new Set(repaired);
  for (const original of notes) {
    const incoming=byId.get(original.id);
    if (!repairedIds.has(original.id)) incoming.editor_supported=original.editor_supported;
    incoming.method=original.method;
    if (original.sharedContactLock!=null) incoming.sharedContactLock=original.sharedContactLock;
  }
  return {score:fresh,repaired};
}

export function calculateV21(editor,score,locks={},options={}) {
  const started=performance.now();
  const repair=reimportLegacyFermataTies(editor,score,options.sourceMusicXML);
  score=repair.score;
  const handProfile=options.handProfile??experimentalProfile;
  const beamWidth=options.beamWidth??16;
  const dfr=createDfrTrace(handProfile,options.dfrDiagnostics??{});
  const run=calculateExperimental(editor,score,locks,{...options,beamWidth,handProfile,
    searchHand,fpa:options.fpaMode!=='off',fpaIntegration:!['off','partial'].includes(options.fpaMode),dfr:options.dfrMode!=='off',functionalDfr:(options.dfrMode??'functional')==='functional',preserveCoverage:true,replayRepeatConflict:true,profileOctavePolicy:true,movementQuality:true,rankingFields,contextualLibrary:true,recoverSearch:true,positionContinuity:true,adaptiveReserve:true,repeatRecovery:true,traceLayers:true,exactRepeats:true,structuresFor:layers=>recognize(layers,options.scaleTemplates),evaluateTransition:contextualBeginnerTransitions,
    // Preserve locks and mandatory attacks before comparing library preferences.
    // Remaining equal paths use stable enumeration; no sum of K criteria.
    rank:c=>[c[0],c[3],c[1],c[2],c[5],c[14],c[12],c[13],c[15],c[8],c[17],c[16],c[6]]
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
    for(const [index,layer] of diagnostic.decisionLayers.entries()) {
      const stateId=hand+':'+layer.atQ;
      const physicalState=layer.dfrFrame?dfr.record(stateId,hand,layer,diagnostic.decisionLayers[index+1]?.dfrFrame?.played):
        {id:stateId,hand,contacts:layer.priorContacts};
      states.push(physicalState);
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
        ...(layer?.dfrPreference?{dfrPreference:layer.dfrPreference}:{}),
        alternatives:layer?'SEE_LAYER_AND_LIBRARY_DECISIONS':'NOT_EVALUATED'};
    }
  }
  run.version=VERSION;
  run.profile={...run.profile,id:PROFILE,version:VERSION};
  run.decisionTrace={schema:'play12.decision-trace/0-draft',version:VERSION,
    commit:options.commit??null,sourceHash:options.sourceHash??null,
    libraries:manifest.libraries,profile:options.handProfile ? {status:'SUPPLIED',version:options.handProfile.version??null} : profileInfo,
    policy:{width:beamWidth,budgetPerHand:options.maxStates??1000000,
      exactRepeats:'fixed non-overlapping three-layer windows, exact timing and pitches',
      libraryPriority:'primary unless an equally feasible contextual route strictly improves the measured evidence',
      rank:rankingFields,
      search:options.exhaustive?'exhaustive candidate traversal':'bounded beam with recovery',
      budgetPortions:options.budgetPortions??[],
      unknownTiming:'no universal threshold',skillRatio:'experimental, not a filter'},
    ...(options.fpaMode==='off'?{}:{fpa:{schema:'play12.fpa/2',mode:options.fpaMode??'integrated',ablations:options.fpaAblations??{},hands:Object.fromEntries(
      Object.entries(run.diagnostics).map(([hand,row])=>[hand,row.fpa??null]))}}),
    attacks,decisions,motorCandidates,groups,states,dfr:{...dfr.result(),mode:options.dfrMode??'functional',usage:Object.fromEntries(Object.entries(run.diagnostics).map(([hand,row])=>[hand,row.dfrUsage??null]))},
    ...(repair.repaired.length ? {sourceRepair:{type:'LEGACY_FERMATA_TIE_REIMPORT',repairedStarts:repair.repaired}} : {}),
    sourceIssues:Object.fromEntries(Object.entries(run.unassignedReasons).filter(([id])=>!Object.hasOwn(attacks,id))),
    hands:run.diagnostics,deferred,
    summary:{assignedAttacks:Object.values(attacks).filter(a=>a.assignment!=null).length,
      attacks:Object.keys(attacks).length,status:run.search_status}};
  run.elapsed_ms=performance.now()-started;
  return run;
}
