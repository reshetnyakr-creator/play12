import {compareOccurrences} from './integration.mjs';

export function implementationTrace(trace,run,score,options,profile) {
  const experimentalMode=options.experimentalMode ?? 'A';
  const configuration={
    experimentalMode, globalPM:options.globalPM!==false, exactPR:options.exactPR!==false,
    synchronizePR:options.synchronizePR!==false, fullTrace:Boolean(options.fullTrace),
    beamWidth:options.beamWidth??16, maxStates:options.maxStates??250000, budgetPortions:options.budgetPortions??[]
  };
  const manifest={commit:trace.commit,engine:trace.version,scoreHash:options.scoreHash??null,
    runId:options.scoreHash?`${options.scoreHash}:${trace.commit??'local'}:${JSON.stringify(configuration)}`:null,
    configuration,profile:{...trace.profile,
      measured:profile.measured??null,lengthMm:profile.lengthMm??null,palmWidthMm:profile.palmWidthMm??null,
      fingerLengthsMm:profile.fingerLengthsMm??null},
    libraries:trace.libraries,
    norms:{handSpan15:{runtimeMaxPrac:profile.measured?.['15']?.[5]??null,
      experimentalObservation:12,status:'CONTEXT_UNRESOLVED'},
      transition05:'LIVE_REGISTRY_REPEAT_ATTACK; SUSTAINED_TRANSFER_REMAINS_TR06',
      center:'UNKNOWN_WITHOUT_CALIBRATED_HAND_PROFILE'},
    traceMode:options.fullTrace?'FULL_EXECUTED_SEARCH':'COMPACT',
    unexplored:'SEARCH_BUDGET_AND_FRONTIER_FILTERS_REPORTED_PER_PASS'};
  const decisionEvents=[];
  for(const [id,d] of Object.entries(trace.decisions)) {
    const hand=trace.attacks[id].hand;
    const search=trace.hands[hand];
    const node=search.decisionLayers[d.layer];
    const next={decisionId:`final:${id}`,parentDecisionIds:node?[`layer:${hand}:${node.index}`]:[],
      stage:'FINAL',hand,attackIds:[id],positionId:d.positionId,brickId:d.brickId,
      msId:trace.motorCandidates[d.brickId]?.type??null,
      patternId:null,candidateId:d.source?.variant??null,ruleId:'R28_OUTPUT_VALIDATION',sourceRef:'FE–08/12/18, R28',
      module:'implementation-trace.mjs',function:'implementationTrace',revision:trace.commit,
      input:{sourceIds:trace.attacks[id].sourceIds},condition:'retained and validated assignment',
      outcome:d.selected==null?'UNRESOLVED':d.physical,reasonCode:d.reason,
      output:{finger:d.selected,source:d.source}};
    d.decisionId=next.decisionId;
    d.traceRef={hand,passId:search.integration?.selectedPass??search.selectedPass??null,layer:d.layer,stateId:node?.stateId??null};
    decisionEvents.push(next);
  }
  for(const [hand,data] of Object.entries(trace.hands))for(const layer of data.decisionLayers) {
    decisionEvents.push({decisionId:`layer:${hand}:${layer.index}`,
      parentDecisionIds:layer.index?[`layer:${hand}:${layer.index-1}`]:[],
      stage:'CONNECTION',hand,attackIds:layer.attackRefs,positionId:layer.positionId,
      brickId:layer.brickIds?.[0]??null,msId:null,patternId:null,candidateId:layer.stateId,
      ruleId:'TC01-05',sourceRef:'MS × PM §24',module:'routes.mjs',function:'mapRoutes',revision:trace.commit,
      input:{held:layer.priorContacts,atQ:layer.atQ},condition:'DFR, contacts and TR',
      outcome:layer.connection.verdict,reasonCode:layer.transition?.reasons?.join(',')??null,
      output:{transition:layer.transition,post:layer.post?.configurationId??null}});
  }
  const occurrences=Object.entries(trace.hands).flatMap(([hand,d])=>
    compareOccurrences(d.integration?.patterns??[], run.contactAssignments, trace.decisions, hand));
  return {manifest,score:{original:score.score,editorTiming:{tempoMap:score.editor?.tempoMap??null,
    metricMap:score.editor?.metricMap??null},contacts:run.contacts},events:decisionEvents,occurrences,
    checkColumns:['parentStateId','attackId','finger','reason','templateId'],
    frameColumns:['configurationId','fingerStates','entries'],
    accessibilityColumns:['finger','key','zone','reason','action','pairStatus','poseStatus','pairFacts','limitingContacts'],
    transitionColumns:['TR','variant','applicability','reasons','dfrStatus','dfrReason','positionCompatibility','policyResolution','eligible','evidence'],
    modules:{position:'global-position-map.mjs',pattern:'global-patterns.mjs',ms:'maps.mjs',
      library:'integration.mjs#preflight',filter:'candidates.mjs#placements',connection:'movement.mjs#connect',
      search:'routes.mjs#mapRoutes', final:'fingering-v2/adapter.mjs#validateResults'},
    report:{summary:trace.summary,validation:run.validation,physicalComfort:'NOT_CERTIFIED',
      unresolved:run.unassignedReasons, reproduction:'Use the same imported score, commit, configuration and Hand Profile.'}};
}
