import {integrated, preparePosition, positionRoutes, preflight, exactComponents} from './integration.mjs';
import {globalPositionMap} from './global-position-map.mjs';
import {repeatConstraints,repeatKey} from './repeats.mjs';
import {routeEvidence,compareRouteEvidence} from '../fingering-v2/fpa-choice.mjs';
import {contactTransfers} from '../fingering-v2/fpa-movement.mjs';
import {buildMaps,publicMap} from './maps.mjs';
import {generators,placements,intervalEvidence} from './candidates.mjs';
import {connect,fingerState,reachRows,prepare,centerUse} from './movement.mjs';

const rank=(a,b)=>a.missed-b.missed||a.substitutions-b.substitutions||a.discomfort-b.discomfort||
  a.octaves-b.octaves||a.simple-b.simple||b.library-a.library||b.ready-a.ready||b.center-a.center||a.signature.localeCompare(b.signature);

const usable=row=>row.zone==='COMFORTABLE'||row.zone==='RELAXED';
const ref=n=>({id:n.id,key:n.key,finger:n.finger,releaseQ:String(n.end)});

function binds(state,pattern,records,constraints,index) {
  const pending=new Map(state.patterns);
  const record=(key,slot,finger)=>{
    const previous=pending.get(key)??[];
    if(finger<1||finger>5||previous[slot]!=null&&previous[slot]!==finger)return false;
    const next=previous.slice();
    next[slot]=finger;
    pending.set(key,next);
    return true;
  };
  for(const [slot,n] of records.entries()) {
    if(n.finger==null)continue;
    if(pattern&&!record(repeatKey(pattern),slot,n.finger))return null;
    for(const link of constraints.links?.get(n.id)??[])
      if(constraints.last.get(link.key)>=index&&!record(link.key,link.slot,n.finger+link.delta))return null;
  }
  for(const key of pending.keys())if(constraints.last.get(key)<=index)pending.delete(key);
  return pending;
}

function frontierKey(s) {
  return JSON.stringify([s.records.map(n=>[n.id,n.finger,n.template?.id]),s.active.map(ref),
    s.shape.map(ref),s.last?ref(s.last):null,s.motion?.selected,s.preparation,s.preparedForAttack,
    s.prev?.stateId??s.prev?.quality,s.substitution,[...(s.pendingLibrary??[])],
    [...s.lanes].map(([id,l])=>[id,ref(l.last),l.mapping,l.template?.id]),
    [...s.patterns]]);
}

function routeNodes(state) {
  const nodes=[];
  for(let node=state;node?.prev;node=node.prev)nodes.push(node);
  return nodes.reverse();
}

function librarySlots(forms) {
  return new Map(forms.filter(form=>form.rank!=null).flatMap(form=>
    (form.attackIds??[form.brickId]).map(id=>[id,form.rank])));
}

function compare(candidate,other,config) {
  if(candidate.coverageSignature!==other.coverageSignature)
    return {left:candidate.id,right:other.id,reason:'DIFFERENT_ASSIGNED_SCOPE',scope:null,
      status:'INCOMPARABLE',criteria:{},direction:0,basis:null};
  const review=compareRouteEvidence(candidate.evidence,other.evidence);
  const closed=k=>review.criteria[k]?.open===0;
  const sign=k=>review.criteria[k]?.status==='BETTER'?1:review.criteria[k]?.status==='WORSE'?-1:0;
  const same=k=>closed(k)&&review.criteria[k].status==='EQUIVALENT';
  // The approved comfort/simplicity rule can be established independently
  // of absent personal skill evidence, provided its own horizon is closed.
  const comparable=review.reason!=='OPPOSING_EVIDENCE'&&review.reason!=='DIFFERENT_HORIZON';
  const coreDirection=comparable&&((same('K02')&&closed('K01')&&sign('K01'))||
    (same('K01')&&closed('K02')&&sign('K02')));
  const selected=(review.status==='CONFIRMED_PREFERENCE'&&review.direction)||coreDirection;
  const leftRanks=candidate.librarySlots??librarySlots(candidate.libraryForms);
  const rightRanks=other.librarySlots??librarySlots(other.libraryForms);
  const directions=new Set();
  for(const [id,a] of leftRanks) {
    const b=rightRanks.get(id)??Infinity;
    if(a!==b)directions.add(a<b?1:-1);
  }
  for(const id of rightRanks.keys())if(!leftRanks.has(id))directions.add(-1);
  const sameHorizon=review.reason!=='DIFFERENT_HORIZON'&&candidate.coverageSignature===other.coverageSignature;
  const libraryDirection=sameHorizon&&directions.size===1?[...directions][0]:0;
  const fullComfort=same('K01');
  const fullSimplicity=same('K02');
  const center=config.centralization!==false&&fullComfort&&fullSimplicity?
    Math.sign(candidate.state.center-other.state.center):0;
  const criteria=Object.fromEntries(Object.entries(review.criteria).filter(([id])=>!['K05','K09'].includes(id)));
  return {left:candidate.id,right:other.id,reason:review.reason,scope:review.reason==='DIFFERENT_HORIZON'?null:[candidate.evidence.scope[0],candidate.evidence.scope.at(-1)],
    status:review.status,criteria,direction:sameHorizon?(selected||libraryDirection||center||0):0,
    basis:!sameHorizon?null:selected?(coreDirection?'COMFORT_SIMPLICITY_RULE':'CONFIRMED_K'):libraryDirection?'FE19':center?'CENTER_AT_EQUAL_COMFORT_AND_SIMPLICITY':null};
}

function choose(routes,options) {
  const candidates=routes.map(({state,map},index)=>{
    const bricks=new Map(map.bricks.map(b=>[b.id,b]));
    const nodes=routeNodes(state);
    const forms=new Map();
    for(const node of nodes)for(const n of node.records) {
      if(n.template)forms.set(n.brickId,{brickId:n.brickId,id:n.template.id,rank:n.template.rank});
      else if(n.brickId&&!forms.has(n.brickId))forms.set(n.brickId,{brickId:n.brickId,id:null});
    }
    const libraryForms=[...forms.values()].filter(n=>bricks.get(n.brickId)?.templates.length)
      .map(form=>({...form,attackIds:bricks.get(form.brickId).attackIds}));
    const evidence=routeEvidence(nodes,{preferenceProfile:options.preferenceProfile});
    evidence.facts=evidence.facts.filter(f=>!f.criteria.some(k=>k==='K05'||k==='K09'));
    const coverageSignature=nodes.flatMap(n=>n.records.filter(r=>r.finger!=null).map(r=>r.id)).join('|');
    return {coverageSignature,id:map.id+':route:'+index,state,map,nodes,evidence,libraryForms,librarySlots:librarySlots(libraryForms),
      libraryRank:libraryForms.filter(r=>r.rank===0).length};
  }).sort((a,b)=>rank(a.state,b.state)||a.id.localeCompare(b.id));
  const eligible=candidates.filter(c=>c.state.missed===candidates[0].state.missed&&c.state.substitutions===candidates[0].state.substitutions);
  const comparisons=[],losers=new Set();
  if(options.ablations?.global!==false)for(let i=0;i<eligible.length;i++)for(let j=i+1;j<eligible.length;j++) {
    const row=compare(eligible[i],eligible[j],options.comparison??{});
    comparisons.push(row);
    if(row.direction)losers.add(row.direction>0?row.right:row.left);
  }
  const survivors=eligible.filter(c=>!losers.has(c.id));
  const selected=survivors[0]??eligible[0];
  const openTransition=selected.nodes.some(n=>n.motion.selected?.policyResolution==='ALTERNATIVES_UNRESOLVED');
  const wins=comparisons.filter(c=>c.direction>0&&c.left===selected.id||c.direction<0&&c.right===selected.id);
  return {selected,comparisons,alternatives:eligible.filter(c=>c!==selected).map(c=>({id:c.id,mapId:c.map.id,
    libraryForms:c.libraryForms,assignments:Object.fromEntries(c.nodes.flatMap(n=>n.records.map(r=>[r.id,r.finger])))})),
    fallbackReason:openTransition?'OPEN_TRANSITION_POLICY':survivors.length===0?'COMPARISON_CYCLE':survivors.length>1?'MULTIPLE_UNDEFEATED_ROUTES':wins.length?null:'NO_COMPARATIVE_WIN',
    basis:!openTransition&&survivors.length===1&&wins.length?[...new Set(wins.map(w=>w.basis))].join('+'):'TECHNICAL_FALLBACK'};
}

function keepFrontier(ordered,width) {
  // Continue each accepted form through its internal attacks and first exit.
  // These representatives consume the same per-hand verification budget.
  const libraryRepresentatives=new Map();
  for(const state of ordered) {
    const forms=state.pendingLibrary?.keys()??[];
    for(const id of forms)if(id&&!libraryRepresentatives.has(id))libraryRepresentatives.set(id,state);
  }
  const representatives=new Map();
  for(const state of ordered) {
    const key=JSON.stringify([...state.patterns]);
    if(!representatives.has(key))representatives.set(key,state);
  }
  // Keep competing exact repeat bindings alive when the ordinary queue
  // would spend every slot on variations of one early signature.
  const diverse=[...representatives.values()];
  const seen=new Set(diverse);
  const main=[...diverse,...ordered.filter(state=>!seen.has(state))].slice(0,width);
  const mainSet=new Set(main);
  const reserve=[...new Set(libraryRepresentatives.values())].filter(state=>!mainSet.has(state)).slice(0,width);
  return [...main,...reserve];
}

function exportFrame(frame) {
  return [frame.configurationId,frame.fingers,frame.maps.flatMap(row=>row.entries.map(e=>[
    e.finger,e.key,e.zone,e.reason,e.action,e.L1?.status,e.L2?.status,
    e.L1?.facts?.map(f=>[f.low,f.high,f.zone,f.limits]), e.limitingContacts
  ]))];
}

function exportTransitions(transitions) {
  return transitions?.map(t=>[t.TR,t.variant,t.applicability,t.reasons,t.dfr?.status,t.dfr?.reason,
    t.positionCompatibility,t.policyResolution,t.eligible,t.evidence]);
}

function mapRoutes(map,layers,blocked,options,limit) {
  const tracking=generators(map);
  const hand=layers[0][0].hand;
  const constraints=integrated(options)
    ? exactComponents(options.synchronizePR ? options.integrationPatterns : [],layers)
    : repeatConstraints(map,layers,blocked,options);
  const {patterns}=constraints;
  const ordinals=new Map(layers.flatMap((layer,k)=>layer.map(n=>[n.id,k])));
  const locks=layers.flat().filter(n=>n.lock!=null&&!blocked.has(n.id));
  const templatePlans=new Map();
  const contextualEnd=new Map();
  for(const brick of map.bricks) {
    const end=brick.notes.reduce((max,n)=>{
      const at=ordinals.get(n.id), pattern=patterns.get(at);
      return Math.max(max,at+1,pattern?constraints.last.get(repeatKey(pattern))+1:0);
    },0);
    contextualEnd.set(brick.id,end);
  }
  for(const brick of map.bricks)for(const template of brick.templates) {
    const planned=new Map();
    let invalid=false;
    for(const [j,n] of brick.notes.entries()) {
      const finger=template.fingers[j], ordinal=ordinals.get(n.id);
      if(blocked.has(n.id)||n.lock!=null&&n.lock!==finger)invalid=true;
      if(!planned.has(ordinal))planned.set(ordinal,Array.from({length:layers[ordinal].length},()=>({finger:null})));
      planned.get(ordinal)[layers[ordinal].findIndex(c=>c.id===n.id)]={id:n.id,finger};
    }
    templatePlans.set(template,{invalid,planned});
  }
  function templateConflict(state,entry,index) {
    const plan=templatePlans.get(entry.template);
    if(!plan||tracking.get(entry.id).i!==0)return null;
    if(plan.invalid)return 'TEMPLATE_CONTACT_OR_LOCK_CONFLICT';
    let patterns=state.patterns;
    for(const [at,records] of plan.planned) {
      if(at<index)continue;
      patterns=binds({patterns},constraints.patterns.get(at),records,constraints,at);
      if(!patterns)return 'TEMPLATE_FE10_CONFLICT';
    }
    return null;
  }
  const diagnostics=[], repeatHints=new Map();
  const hintConflicts=state=>[...(options.repeatHints??[])].reduce((total,[key,candidates])=>{
    const actual=state.patterns.get(key);
    return total+Number(Boolean(actual&&!candidates.some(possible=>actual.every((f,i)=>f==null||possible[i]==null||f===possible[i]))));
  },0);
  const seed={last:null,active:[],shape:[],position:null,lanes:new Map(),patterns:new Map(),signature:'',
    stateId:0,pendingLibrary:new Map(),missed:0,discomfort:0,center:0,simple:0,octaves:0,ready:0,library:0,substitutions:0};
  let beam=[seed], visited=0,pruned=0,peak=0,truncatedAt=null, nextStateId=1;
  for(const [i,layer] of layers.entries()) {
    const next=layers[i+1]??[];
    const pos=map.pm.byId.get(layer[0].id);
    const at=layer[0].start;
    const futureLocks=locks.filter(n=>ordinals.get(n.id)>i&&layer.some(c=>n.start.cmp(c.end)<0));
    const pattern=patterns.get(i);
    const checks=[], tried=new Map(), retained=[], decisions=new Map(), conflictingRepeat=[];
    const preFrames=new Map(), postFrames=new Map();
    function frame(cache,state,held,targets) {
      const key=JSON.stringify([state.position?.id,state.shape.map(ref),held.map(ref),state.last?.id]);
      if(!cache.has(key))cache.set(key,{...fingerState(state,held,targets,at,hand,options),frameIndex:cache.size});
      return cache.get(key);
    }
    const recordLibrary=(event)=>{
      const key=options.fullTrace||options.traceLifecycle?decisions.size:JSON.stringify([event.reason,event.records]);
      if(decisions.has(key))decisions.get(key).count++;
      else decisions.set(key,{...event,count:1});
    };
    let parentState=0;
    const audit=(id,finger,reason,template)=>{
      if(options.fullTrace)checks.push([parentState,id,finger,reason,template??null]);
      const key=JSON.stringify([id,finger,reason,template??null]);
      if(!tried.has(key))tried.set(key,{id,finger,reason,template:template??null,count:0});
      tried.get(key).count++;
    };
    const pushFrom=(state,held,substitution=null,allowPartial=false)=>{
      parentState=state.stateId;
      const pre=frame(preFrames,state,held,layer);
      for(const {records,lanes} of placements(layer,tracking,state,held,pos,pre,{...options,repeatDomains:constraints.domains,allowPartial},blocked,audit)) {
        if(visited>=limit) {
          truncatedAt??=i;
          break;
        }
        visited++;
        const picked=records.filter(n=>n.finger!=null);
        if(!picked.length){
          if(options.fullTrace)recordLibrary({reason:'NO_ASSIGNED_CONTACT',from:state.stateId,records:records.map(n=>[n.id,n.finger,n.reason])});
          continue;
        }
        const templateReason=picked.map(n=>templateConflict(state,n,i)).find(Boolean);
        const carried=templateReason?null:binds(state,pattern,records,constraints,i);
        const collision=picked.find(n=>futureLocks.some(l=>l.start.cmp(n.end)<0&&
          (l.key===n.key||l.lock===n.finger)));
        const linked=carried&&!collision?connect(state,held,picked,layer,pos,picked.some(n=>n.template),options):null;
        if(!linked||linked.reason) {
          const reason=templateReason??(!carried?'FE10_CONFLICT':collision?'FUTURE_LOCK_CONFLICT':linked.reason);
          if(pattern&&reason==='FE10_CONFLICT')
            conflictingRepeat.push(records.map(n=>n.finger));
          for(const n of picked)audit(n.id,n.finger,reason,n.template?.id);
          if(options.fullTrace||options.traceLifecycle||picked.some(n=>n.template))recordLibrary({reason,from:state.stateId,records:picked.map(n=>[n.id,n.finger,n.template?.id]),transitions:options.fullTrace?exportTransitions(linked?.transitions):linked?.transitions,preFrame:pre.frameIndex});
          continue;
        }
        const pendingLibrary=new Map([...state.pendingLibrary].filter(([,end])=>end>=i));
        for(const n of picked)if(n.template)
          pendingLibrary.set(n.brickId+'|'+n.template.id,contextualEnd.get(n.brickId));
        for(const motion of linked.motions) {
          const post=frame(postFrames,{shape:motion.shape,last:picked.at(-1),position:pos},linked.active,next);
          const goals=next.flatMap(n=>reachRows(post,n));
          const moving=motion.selected?.applicability==='UNKNOWN'?0:Number(Boolean(motion.selected?.TR));
          const middle=options.comparison?.centralization===false?0:centerUse(pos,picked);
          const prep=prepare({shape:motion.shape,active:linked.active,position:pos},motion,picked,next,options);
          retained.push({stateId:nextStateId++,prev:state,records,lanes,pendingLibrary,patterns:carried,pattern,active:linked.active,shape:motion.shape,
            last:picked.at(-1),position:pos,reach:motion.reach,physical:linked.physical,motion,quality:motion.quality,
            picked,pre,post,preparedForAttack:state.preparation?.find(p=>picked.some(n=>n.id===p.event&&n.finger===p.finger))??null,preparation:prep,
            interval:intervalEvidence(hand,picked,state,tracking.get(layer[0].id).brick.type),substitution,
            signature:state.signature+records.map(n=>n.finger??0).join(''),
            missed:state.missed+records.length-picked.length,
            center:state.center+middle,library:state.library+picked.filter(n=>n.template?.rank===0).length,
            discomfort:state.discomfort+(linked.physical.discomfort??0)+(motion.quality.positionalDiscomfort??0),
            simple:state.simple+moving+motion.quality.sameFingerRelocation,
            octaves:state.octaves+motion.quality.octaveDeviation,
            ready:state.ready+goals.filter(usable).length,
            substitutions:state.substitutions+Number(Boolean(substitution))});
          for(const n of picked)audit(n.id,n.finger,motion.unknown?'UNKNOWN':'PASS',n.template?.id);
        }
      }
    };
    for(const state of beam) {
      if(visited>=limit){truncatedAt??=i;break;}
      pushFrom(state,state.active.filter(n=>n.end.cmp(at)>0));
    }
    if(!retained.length&&visited<limit&&options.ablations?.connections!==false)for(const state of beam) {
      if(visited>=limit)break;
      const held=state.active.filter(n=>n.end.cmp(at)>0);
      const exclusivity='OPEN';
      for(const transfer of contactTransfers(state,held,layer,options,exclusivity)) {
        audit(transfer.event.contact,transfer.event.to,'TR06_'+transfer.event.status);
        if(transfer.event.status==='PASS')
          pushFrom({...state,shape:transfer.shape,active:transfer.after},transfer.after,transfer.event);
      }
    }
    if(!retained.length&&visited<limit&&layer.length>1)for(const state of beam)
      pushFrom(state,state.active.filter(n=>n.end.cmp(at)>0),null,true);
    peak=Math.max(peak,retained.length);
    if(retained.length) {
      const unique=new Map();
      const hintRanks=options.repeatHints?.size?new Map(retained.map(s=>[s,hintConflicts(s)])):null;
      for(const state of retained.sort((a,b)=>a.missed-b.missed||
        (hintRanks?hintRanks.get(a)-hintRanks.get(b):0)||rank(a,b))) {
        const key=frontierKey(state);
        if(!unique.has(key))unique.set(key,state);
      }
      beam=keepFrontier([...unique.values()],options.beamWidth);
      pruned+=unique.size-beam.length;
      const kept=new Set(beam), distinct=new Set(unique.values());
      for(const state of retained)if(options.fullTrace||options.traceLifecycle||state.records.some(n=>n.template))recordLibrary({
        id:state.stateId,from:state.prev.stateId,reason:kept.has(state)?'RETAINED':distinct.has(state)?'BEAM_PRUNED':'DEDUPLICATED',
        records:state.records.map(n=>[n.id,n.finger,n.template?.id]),held:state.active.map(ref),
        repeat:[...state.patterns.keys()],pre:state.pre.configurationId,post:state.post.configurationId,
        transition:state.motion.selected?.TR,physical:state.physical,
        ...(options.fullTrace&&{selectedTransition:state.motion.selected?.TR,transitions:exportTransitions(state.motion.transitions),
          preFrame:state.pre.frameIndex,postFrame:state.post.frameIndex})
      });
    } else {
      if(pattern&&conflictingRepeat.length) {
        const possible=new Map(conflictingRepeat.map(f=>[JSON.stringify(f),f]));
        repeatHints.set(repeatKey(pattern),[...possible.values()]);
      }
      beam=beam.map(state=>{
        const records=layer.map(n=>({...n,brickId:tracking.get(n.id).brick.id,finger:null,reason:blocked.get(n.id)??(
          truncatedAt!=null?(i===truncatedAt?'SEARCH_BUDGET':'UPSTREAM_UNRESOLVED'):
            [...tried.values()].some(v=>v.id===n.id&&v.reason==='FE10_CONFLICT')?'FE10_CONFLICT':'NO_RETAINED_CONTINUATION')}));
        return {...state,stateId:nextStateId++,prev:state,records,pattern,picked:[],substitution:null,
          motion:{fit:{status:'UNKNOWN'},unknown:true,effect:'UNASSIGNED',transitions:[]},physical:{unknown:1},quality:{},
          pre:null,post:null,preparedForAttack:null,preparation:null,interval:null,missed:state.missed+layer.length,
          signature:state.signature+'0'.repeat(layer.length)};
      });
    }
    diagnostics.push({atQ:String(at),attackIds:layer.map(n=>n.id),positionId:pos.id,frontier:beam.length,
      generated:retained.length,budget:{used:visited,limit},attempts:[...tried.values()],
      ...(options.fullTrace&&{checks,frames:{pre:[...preFrames.values()].map(exportFrame),post:[...postFrames.values()].map(exportFrame)}}),
      ...(decisions.size&&{libraryLifecycle:[...decisions.values()]})});
  }
  return {beam,map,diagnostics,repeatHints,repeatDomains:{status:constraints.status,equation:constraints.equation},search:{visited,pruned,peak,truncatedAt}};
}

function details(node,index) {
  const incoming=node.prev.active.filter(n=>n.end.cmp(node.records[0].start)>0);
  const progressed=node.picked.length>0;
  const continuity=incoming.every(n=>node.active.some(a=>a.id===n.id&&a.key===n.key&&a.end.cmp(n.end)===0));
  const boundary=Boolean(node.prev.position&&node.prev.position.id!==node.position?.id);
  const admitted=node.motion.selected?.positionCompatibility!=='INCOMPATIBLE';
  const addressed=Boolean(node.pre?.maps.length&&node.post?.maps.length);
  return {index,stateId:node.stateId,parentStateId:node.prev.stateId,atQ:String(node.records[0].start),attackRefs:node.records.map(n=>n.id),
    brickIds:[...new Set(node.records.map(n=>n.brickId))],positionId:node.position?.id,
    priorContacts:node.prev.active.filter(n=>n.end.cmp(node.records[0].start)>0).map(ref),
    selected:node.records.map(n=>({...ref(n),reason:n.reason??null,template:n.template?.id??null})),
    physical:node.physical,transition:node.motion.selected??null,transitions:node.motion.transitions,fit:node.motion.fit,
    post:node.post,pre:node.pre,preparation:node.preparation,prepared:node.preparedForAttack,interval:node.interval,
    effect:node.motion.effect,substitution:node.substitution,repeat:node.pattern??null,
    connection:{contracts:['TC01','TC02','TC03','TC04','TC05'],boundary,
      chronology:{from:node.prev.records?.map(r=>r.id)??[],to:node.records.map(r=>r.id),preserved:continuity},
      position:{from:node.prev.position?.id??null,to:node.position?.id??null,admitted},
      reachability:{addressed,pre:node.pre?.configurationId??null,post:node.post?.configurationId??null,
        ready:node.preparedForAttack?.status??'UNKNOWN'},
      obligations:{openRepeatPhases:[...node.patterns.keys()],transitionAlternatives:node.motion.transitions.map(t=>t.TR)},
      verdict:progressed?node.motion.unknown?'UNKNOWN':'PASS':'NOT_EVALUATED'}};
}

export function searchV3(contacts,blocked,settings) {
  const options={...settings,beamWidth:settings.beamWidth??16};
  const graphBeforeMS=contacts.length&&integrated(options)?preparePosition(contacts,options):null;
  const stage1=buildMaps(contacts,options.handProfile,{joint:options.ablations?.joint!==false,positionAnalysis:graphBeforeMS});
  if(!stage1.layers.length)return {results:[],maps:[],decisionLayers:[],search:{visited:0,peak:0,pruned:0,truncatedAt:null}};
  const useIntegration=integrated(options);
  const graph=graphBeforeMS;
  const integrationPatterns=useIntegration&&options.experimentalMode!=='B'&&options.exactPR!==false?
    (graph?.patterns??globalPositionMap(contacts,contacts[0].hand,options.handProfile).patterns):[];
  options.integrationPatterns=integrationPatterns;
  const sync=useIntegration&&options.experimentalMode==='D'&&options.exactPR!==false&&options.synchronizePR!==false&&integrationPatterns.length>0;
  options.synchronizePR=Boolean(sync);
  const maps=positionRoutes(stage1,graph,options);
  const lookups=[];
  if(useIntegration)for(const [i,map] of maps.entries()){
    const checked=preflight(map,options.handProfile,blocked);
    maps[i]=checked.map;
    lookups.push({mapId:map.id,bricks:checked.lookups});
  }
  const budget=(options.maxStates??250000)+(options.budgetPortions??[]).reduce((sum,n)=>sum+n,0);
  if(!Number.isSafeInteger(budget)||budget<0)throw new RangeError('Invalid search budget');
  const explored=[], unprocessed=[];
  const reserve=sync?Math.floor(budget/2):0;
  let unused=budget-reserve;
  for(const [i,map] of maps.entries()) {
    const mapsLeft=maps.length-i;
    // Give the first map room to reach its full horizon before using the rest
    // for competitors. An unused share remains available to later maps.
    const quota=mapsLeft===1?unused:i===0?Math.ceil(unused/2):Math.ceil(unused/mapsLeft);
    if(quota===0&&i>0)unprocessed.push({mapId:map.id,status:'NOT_EVALUATED',reason:'SEARCH_BUDGET'});
    else {
      const pass=mapRoutes(map,stage1.layers,blocked,options,quota);
      explored.push(pass);
      unused-=pass.search.visited;
    }
  }
  const passes=explored.slice();
  const missed=pass=>Math.min(...pass.beam.map(state=>state.missed));
  const knownBlocked=contacts.filter(n=>blocked.has(n.id)).length;
  const retryWidth=Math.min(64,options.beamWidth*4);
  let remaining=budget-reserve-passes.reduce((n,p)=>n+p.search.visited,0);
  // When the position gate removes routes and every map misses attacks,
  // revisit the affected frontiers with only the unused search budget.
  for(const [i,pass] of explored.entries()) {
    if(remaining<=0||retryWidth<=options.beamWidth||explored.some(p=>missed(p)<=knownBlocked))break;
    const reason=pass.repeatHints.size?'FE10_CONFLICT':
      pass.diagnostics.some(layer=>layer.attempts.some(a=>a.reason==='PM_TRANSFER_REQUIRED'))?'PM_TRANSFER_REQUIRED':null;
    if(!pass.search.pruned||!reason)continue;
    const retry=mapRoutes(pass.map,stage1.layers,blocked,{...options,beamWidth:retryWidth,repeatHints:pass.repeatHints},remaining);
    retry.retry={reason,repeatHints:[...pass.repeatHints],fromWidth:options.beamWidth,width:retryWidth,
      missedBefore:missed(pass),missedAfter:missed(retry)};
    passes.push(retry);
    remaining-=retry.search.visited;
    if(missed(retry)<missed(pass))explored[i]=retry;
  }
  if(sync&&explored.every(p=>missed(p)>knownBlocked)) {
    const best=explored.reduce((a,b)=>missed(b)<missed(a)?b:a);
    const available=budget-passes.reduce((n,p)=>n+p.search.visited,0);
    if(available>0) {
      const relaxed=mapRoutes(best.map,stage1.layers,blocked,{...options,synchronizePR:false},available);
      relaxed.retry={reason:'EXACT_PR_NO_COMPLETE_RETAINED_ROUTE'};
      passes.push(relaxed);
      if(missed(relaxed)<missed(best))explored[explored.indexOf(best)]=relaxed;
    }
  }
  const chosen=choose(explored.flatMap(({beam,map})=>beam.map(state=>({state,map}))),options);
  const {map,nodes}=chosen.selected;
  const winner=explored.find(p=>p.map===map);
  const results=nodes.flatMap(node=>node.records.map(n=>({contact:n,finger:n.finger,reasonCode:n.reason,
    groupId:map.pm.byId.get(n.id).id,evidence:n.template?{variant:n.template.id,provenance:n.template.provenance,structureId:n.brickId}:
      n.finger==null?null:{interval:node.interval,structureId:n.brickId},
    confidence:n.finger==null?'NOT_EVALUATED':node.motion.unknown?'UNKNOWN':'PASS'})));
  const {truncatedAt}=winner.search;
  return {results,maps:maps.map(publicMap),
    ...(options.fullTrace&&!useIntegration&&{legacyFullSearch:passes.map((p,i)=>({passId:i,mapId:p.map.id,
      layers:p.diagnostics,search:p.search,retry:p.retry??null})),selectedPass:passes.indexOf(winner)}),
    ...(useIntegration&&{integration:{graph,recognized:stage1.recognized,patterns:integrationPatterns,lookups,requestedSynchronization:sync,
      appliedSynchronization:sync&&!winner.retry?.reason?.startsWith('EXACT_PR'),
      passes:options.fullTrace?passes.map((p,i)=>({passId:i,mapId:p.map.id,layers:p.diagnostics,
        search:p.search,retry:p.retry??null})):null,selectedPass:passes.indexOf(winner)}}),selectedMap:map.id,candidateCount:stage1.candidateCount,
    decisionLayers:nodes.map(details),candidateLayers:options.fullTrace?winner.diagnostics.map(({checks,frames,libraryLifecycle,...metadata})=>metadata):winner.diagnostics,
    mapSearch:[...passes.map(r=>({mapId:r.map.id,status:r.search.truncatedAt!=null?'SEARCH_BUDGET':
      r.search.pruned?'BEAM_LIMITED':'TRAVERSED',...r.search,repeatDomains:r.repeatDomains,...(r.retry&&{retry:r.retry})})),...unprocessed],
    librarySearch:options.fullTrace?[]:passes.map(p=>({mapId:p.map.id,retry:p.retry,layers:p.diagnostics.filter(l=>l.libraryLifecycle)})),
    substitutions:nodes.map(n=>n.substitution).filter(Boolean),
    selection:{basis:chosen.basis,fallbackReason:chosen.fallbackReason,id:chosen.selected.id,comparisons:chosen.comparisons,alternatives:chosen.alternatives,
      configuration:{comparison:options.comparison??{},ablations:options.ablations??{},budget,width:options.beamWidth}},
    search:{visited:passes.reduce((n,r)=>n+r.search.visited,0),pruned:passes.reduce((n,r)=>n+r.search.pruned,0),
      peak:Math.max(...passes.map(r=>r.search.peak)),truncatedAt}};
}
