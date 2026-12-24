import {implementationTrace} from './implementation-trace.mjs';
import {calculateExperimental} from '../fingering-v2/adapter.mjs';
import {experimentalProfile,profileInfo} from '../fingering-v21/profile.mjs';
import manifest from '../fingering-v2/data/manifest.json' with {type:'json'};
import {searchV3} from './routes.mjs';

export const VERSION='3.0-experimental';
export const PROFILE='experimental-v3';

export function calculateV3(editor,score,locks={},options={}) {
  const started=performance.now();
  const run=calculateExperimental(editor,score,locks,{...options,searchHand:searchV3,handProfile:options.handProfile??experimentalProfile});
  const attacks={},decisions={},groups={},motorCandidates={};
  const indices={};
  for(const [hand,data] of Object.entries(run.diagnostics)) {
    const map=data.maps.find(m=>m.id===data.selectedMap);
    indices[hand]={map,layers:new Map(data.decisionLayers.map(layer=>[layer.atQ,layer]))};
    for(const group of map?.positions??[])groups[group.id]=group;
    for(const brick of map?.bricks??[])motorCandidates[brick.id]=brick;
  }
  for(const contact of run.contacts) {
    const {id,hand,key,voice,start,end}=contact;
    const {map,layers}=indices[hand];
    const owner=map.ownership[id], layer=layers.get(start);
    const detail=run.details[id];
    attacks[id]={sourceIds:contact.ids,hand,midi:key,voice,onsetQ:start,releaseQ:end,assignment:run.contactAssignments[id]};
    decisions[id]={...owner,motorCandidates:[owner.brickId],groupRef:owner.positionId,layer:layer?.index??null,
      selected:attacks[id].assignment,source:detail.evidence??null,reason:detail.reasonCode??null,physical:detail.confidence};
  }
  run.version=VERSION;
  run.profile={...run.profile,id:PROFILE,version:VERSION};
  run.decisionTrace={schema:'play12.decision-trace/0-draft',architecture:'ms-pm/1',version:VERSION,
    commit:options.commit??null,sourceHash:options.sourceHash??null,
    libraries:manifest.libraries,profile:options.handProfile?{status:'SUPPLIED',version:options.handProfile.version??null}:profileInfo,
    summary:{attacks:run.contacts.length,assignedAttacks:Object.values(run.contactAssignments).filter(f=>f!=null).length,status:run.search_status},
    policy:{skillBank:false,weights:null,fe10:'exact repeated three-layer windows inherited from v2.1.8',mode:'Beginner'},
    attacks,decisions,groups,motorCandidates,hands:run.diagnostics};
  if(options.experimentalMode || options.fullTrace)
    run.decisionTrace.implementation=implementationTrace(run.decisionTrace,run,score,options,options.handProfile??experimentalProfile);
  run.elapsed_ms=performance.now()-started;
  return run;
}

export function explainAttack(trace,attackId) {
  const attack=trace.attacks[attackId];
  if(!attack)return null;
  const decision=trace.decisions[attackId], hand=trace.hands[attack.hand];
  return {attack,decision,brick:trace.motorCandidates[decision.brickId],position:trace.groups[decision.positionId],
    layer:hand.decisionLayers[decision.layer],candidates:hand.candidateLayers[decision.layer],
    basis:hand.selection.basis,alternatives:hand.selection.alternatives.map(r=>({id:r.id,mapId:r.mapId,finger:r.assignments[attackId]}))};
}
