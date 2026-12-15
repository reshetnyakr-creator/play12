import {repeatConstraints,repeatKey} from './repeats.mjs';
import {routeEvidence,compareRouteEvidence} from '../fingering-v2/fpa-choice.mjs';
import {contactTransfers} from '../fingering-v2/fpa-movement.mjs';
import {buildMaps,publicMap} from './maps.mjs';
import {generators,placements,intervalEvidence} from './candidates.mjs';
import {connect,fingerState,reachRows,prepare,centerUse} from './movement.mjs';

const rank=(a,b)=>a.missed-b.missed||a.substitutions-b.substitutions||a.discomfort-b.discomfort||
  a.simple-b.simple||b.library-a.library||b.ready-a.ready||b.center-a.center||a.signature.localeCompare(b.signature);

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
    s.shape.map(ref),s.last?ref(s.last):null,s.motion?.selected?.TR,
    [...s.lanes].map(([id,l])=>[id,ref(l.last),l.mapping,l.template?.id]),
    [...s.patterns]]);
}

function routeNodes(state) {
  const nodes=[];
  for(let node=state;node?.prev;node=node.prev)nodes.push(node);
  return nodes.reverse();
}

function compare(candidate,other,config) {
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
  const matched=candidate.libraryForms.length&&other.libraryForms.length&&
    candidate.libraryForms.map(r=>r.brickId).join('|')===other.libraryForms.map(r=>r.brickId).join('|');
  // An unconfirmed advantage cannot suppress a primary library form.
  const libraryDirection=matched?Math.sign(candidate.libraryRank-other.libraryRank):0;
  const fullComfort=same('K01');
  const fullSimplicity=same('K02');
  const center=config.centralization!==false&&fullComfort&&fullSimplicity?
    Math.sign(candidate.state.center-other.state.center):0;
  const criteria=Object.fromEntries(Object.entries(review.criteria).filter(([id])=>!['K05','K09'].includes(id)));
  return {left:candidate.id,right:other.id,scope:review.reason==='DIFFERENT_HORIZON'?null:[candidate.evidence.scope[0],candidate.evidence.scope.at(-1)],
    status:review.status,criteria,direction:selected||libraryDirection||center||0,
    basis:selected?(coreDirection?'COMFORT_SIMPLICITY_RULE':'CONFIRMED_K'):libraryDirection?'FE19':center?'CENTER_AT_EQUAL_COMFORT_AND_SIMPLICITY':null};
}

function choose(routes,options) {
  const candidates=routes.map(({state,map},index)=>{
    const nodes=routeNodes(state);
    const forms=new Map();
    for(const node of nodes)for(const n of node.records) {
      if(n.template)forms.set(n.brickId,{brickId:n.brickId,id:n.template.id,rank:n.template.rank});
      else if(n.brickId&&!forms.has(n.brickId))forms.set(n.brickId,{brickId:n.brickId,id:null});
    }
    const libraryForms=[...forms.values()].filter(n=>map.bricks.find(b=>b.id===n.brickId)?.templates.length);
    const evidence=routeEvidence(nodes,{preferenceProfile:options.preferenceProfile});
    evidence.facts=evidence.facts.filter(f=>!f.criteria.some(k=>k==='K05'||k==='K09'));
    return {id:map.id+':route:'+index,state,map,nodes,evidence,libraryForms,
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
  const wins=comparisons.filter(c=>c.direction>0&&c.left===selected.id||c.direction<0&&c.right===selected.id);
  return {selected,comparisons,alternatives:eligible.filter(c=>c!==selected).map(c=>({id:c.id,mapId:c.map.id,
    libraryForms:c.libraryForms,assignments:Object.fromEntries(c.nodes.flatMap(n=>n.records.map(r=>[r.id,r.finger])))})),
    basis:survivors.length===1&&wins.length?[...new Set(wins.map(w=>w.basis))].join('+'):'TECHNICAL_FALLBACK'};
}

function keepFrontier(ordered,width) {
  const representatives=new Map();
  for(const state of ordered) {
    const key=JSON.stringify([...state.patterns]);
    if(!representatives.has(key))representatives.set(key,state);
  }
  // Keep competing exact repeat bindings alive when the ordinary queue
  // would spend every slot on variations of one early signature.
  const diverse=[...representatives.values()];
  const seen=new Set(diverse);
  return [...diverse,...ordered.filter(state=>!seen.has(state))].slice(0,width);
}

function mapRoutes(map,layers,blocked,options,limit) {
  const tracking=generators(map);
  const hand=layers[0][0].hand;
  const constraints=repeatConstraints(map,layers,blocked,options);
  const {patterns}=constraints;
  const ordinals=new Map(layers.flatMap((layer,k)=>layer.map(n=>[n.id,k])));
  const locks=layers.flat().filter(n=>n.lock!=null&&!blocked.has(n.id));
  const diagnostics=[];
  const seed={last:null,active:[],shape:[],position:null,lanes:new Map(),patterns:new Map(),signature:'',
    missed:0,discomfort:0,center:0,simple:0,ready:0,library:0,substitutions:0};
  let beam=[seed], visited=0,pruned=0,peak=0,truncatedAt=null;
  for(const [i,layer] of layers.entries()) {
    const next=layers[i+1]??[];
    const pos=map.pm.byId.get(layer[0].id);
    const at=layer[0].start;
    const futureLocks=locks.filter(n=>ordinals.get(n.id)>i&&layer.some(c=>n.start.cmp(c.end)<0));
    const pattern=patterns.get(i);
    const tried=new Map(), retained=[];
    const audit=(id,finger,reason,template)=>{
      const key=JSON.stringify([id,finger,reason,template??null]);
      if(!tried.has(key))tried.set(key,{id,finger,reason,template:template??null,count:0});
      tried.get(key).count++;
    };
    const pushFrom=(state,held,substitution=null,allowPartial=false)=>{
      const pre=fingerState(state,held,layer,at,hand,options);
      for(const {records,lanes} of placements(layer,tracking,state,held,pos,pre,{...options,repeatDomains:constraints.domains,allowPartial},blocked,audit)) {
        if(visited>=limit) {
          truncatedAt??=i;
          break;
        }
        visited++;
        const picked=records.filter(n=>n.finger!=null);
        if(!picked.length)continue;
        const carried=binds(state,pattern,records,constraints,i);
        const collision=picked.find(n=>futureLocks.some(l=>l.start.cmp(n.end)<0&&
          (l.key===n.key||l.lock===n.finger)));
        const linked=carried&&!collision?connect(state,held,picked,layer,pos,picked.some(n=>n.template),options):null;
        if(!linked||linked.reason) {
          const reason=!carried?'FE10_CONFLICT':collision?'FUTURE_LOCK_CONFLICT':linked.reason;
          for(const n of picked)audit(n.id,n.finger,reason,n.template?.id);
          continue;
        }
        for(const motion of linked.motions) {
          const post=fingerState({shape:motion.shape,last:picked.at(-1),position:pos},linked.active,next,at,hand,options);
          const goals=next.flatMap(n=>reachRows(post,n));
          const moving=motion.selected?.applicability==='UNKNOWN'?0:Number(Boolean(motion.selected?.TR));
          const middle=options.comparison?.centralization===false?0:centerUse(pos,picked);
          const prep=prepare({shape:motion.shape,active:linked.active,position:pos},motion,picked,next[0],options);
          retained.push({prev:state,records,lanes,patterns:carried,pattern,active:linked.active,shape:motion.shape,
            last:picked.at(-1),position:pos,reach:motion.reach,physical:linked.physical,motion,quality:linked.quality,
            picked,pre,post,preparedForAttack:state.preparation?.event===picked[0]?.id?state.preparation:null,preparation:prep,
            interval:intervalEvidence(hand,picked,state,tracking.get(layer[0].id).brick.type),substitution,
            signature:state.signature+records.map(n=>n.finger??0).join(''),
            missed:state.missed+records.length-picked.length,
            center:state.center+middle,library:state.library+picked.filter(n=>n.template?.rank===0).length,
            discomfort:state.discomfort+(linked.physical.discomfort??0)+(linked.quality.positionalDiscomfort??0),
            simple:state.simple+moving+linked.quality.sameFingerRelocation,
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
      const exclusivity=pruned||[...tried.values()].some(row=>row.reason==='TRANSITION_UNRESOLVED')?'OPEN':'EXHAUSTED';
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
      for(const state of retained.sort(rank)) {
        const key=frontierKey(state);
        if(!unique.has(key))unique.set(key,state);
      }
      pruned+=Math.max(0,unique.size-options.beamWidth);
      beam=keepFrontier([...unique.values()],options.beamWidth);
    } else {
      beam=beam.map(state=>{
        const records=layer.map(n=>({...n,brickId:tracking.get(n.id).brick.id,finger:null,reason:blocked.get(n.id)??(
          truncatedAt!=null?(i===truncatedAt?'SEARCH_BUDGET':'UPSTREAM_UNRESOLVED'):
            [...tried.values()].some(v=>v.id===n.id&&v.reason==='FE10_CONFLICT')?'FE10_CONFLICT':'NO_RETAINED_CONTINUATION')}));
        return {...state,prev:state,records,pattern,picked:[],substitution:null,
          motion:{fit:{status:'UNKNOWN'},unknown:true,effect:'UNASSIGNED',transitions:[]},physical:{unknown:1},quality:{},
          pre:null,post:null,preparedForAttack:null,preparation:null,interval:null,missed:state.missed+layer.length,
          signature:state.signature+'0'.repeat(layer.length)};
      });
    }
    diagnostics.push({atQ:String(at),attackIds:layer.map(n=>n.id),positionId:pos.id,frontier:beam.length,
      generated:retained.length,attempts:[...tried.values()]});
  }
  return {beam,map,diagnostics,repeatDomains:{status:constraints.status,equation:constraints.equation},search:{visited,pruned,peak,truncatedAt}};
}

function details(node,index) {
  return {index,atQ:String(node.records[0].start),attackRefs:node.records.map(n=>n.id),
    brickIds:[...new Set(node.records.map(n=>n.brickId))],positionId:node.position?.id,
    priorContacts:node.prev.active.filter(n=>n.end.cmp(node.records[0].start)>0).map(ref),
    selected:node.records.map(n=>({...ref(n),reason:n.reason??null,template:n.template?.id??null})),
    physical:node.physical,transition:node.motion.selected??null,transitions:node.motion.transitions,fit:node.motion.fit,
    post:node.post,pre:node.pre,preparation:node.preparation,prepared:node.preparedForAttack,interval:node.interval,
    effect:node.motion.effect,substitution:node.substitution,repeat:node.pattern??null,
    connection:{contracts:['TC01','TC02','TC03','TC04','TC05'],boundary:node.prev.position?.id!==node.position?.id,
      verdict:node.picked.length?node.motion.unknown?'UNKNOWN':'PASS':'NOT_EVALUATED'}};
}

export function searchV3(contacts,blocked,settings) {
  const options={...settings,beamWidth:settings.beamWidth??16};
  const stage1=buildMaps(contacts,options.handProfile,{joint:options.ablations?.joint!==false});
  if(!stage1.layers.length)return {results:[],maps:[],decisionLayers:[],search:{visited:0,peak:0,pruned:0,truncatedAt:null}};
  const budget=(options.maxStates??250000)+(options.budgetPortions??[]).reduce((sum,n)=>sum+n,0);
  const initial=Math.max(1,Math.floor(budget/stage1.maps.length));
  const explored=stage1.maps.map(map=>mapRoutes(map,stage1.layers,blocked,options,initial));
  const passes=explored.slice();
  const missed=pass=>Math.min(...pass.beam.map(state=>state.missed));
  const knownBlocked=contacts.filter(n=>blocked.has(n.id)).length;
  const retryWidth=Math.min(64,options.beamWidth*4);
  let remaining=budget-passes.reduce((n,p)=>n+p.search.visited,0);
  // When the position gate removes routes and every map misses attacks,
  // revisit the affected frontiers with only the unused search budget.
  for(const [i,pass] of explored.entries()) {
    if(remaining<=0||retryWidth<=options.beamWidth||explored.some(p=>missed(p)<=knownBlocked))break;
    if(!pass.search.pruned||!pass.diagnostics.some(layer=>layer.attempts.some(a=>a.reason==='PM_TRANSFER_REQUIRED')))continue;
    const retry=mapRoutes(pass.map,stage1.layers,blocked,{...options,beamWidth:retryWidth},remaining);
    retry.retry={reason:'PM_TRANSFER_REQUIRED',fromWidth:options.beamWidth,width:retryWidth,
      missedBefore:missed(pass),missedAfter:missed(retry)};
    passes.push(retry);
    remaining-=retry.search.visited;
    if(missed(retry)<missed(pass))explored[i]=retry;
  }
  const chosen=choose(explored.flatMap(({beam,map})=>beam.map(state=>({state,map}))),options);
  const {map,nodes}=chosen.selected;
  const winner=explored.find(p=>p.map===map);
  const results=nodes.flatMap(node=>node.records.map(n=>({contact:n,finger:n.finger,reasonCode:n.reason,
    groupId:map.pm.byId.get(n.id).id,evidence:n.template?{variant:n.template.id,provenance:n.template.provenance,structureId:n.brickId}:
      n.finger==null?null:{interval:node.interval,structureId:n.brickId},
    confidence:n.finger==null?'NOT_EVALUATED':node.motion.unknown?'UNKNOWN':'PASS'})));
  const {truncatedAt}=winner.search;
  return {results,maps:stage1.maps.map(publicMap),selectedMap:map.id,candidateCount:stage1.candidateCount,
    decisionLayers:nodes.map(details),candidateLayers:winner.diagnostics,
    mapSearch:passes.map(r=>({mapId:r.map.id,...r.search,repeatDomains:r.repeatDomains,...(r.retry&&{retry:r.retry})})),
    substitutions:nodes.map(n=>n.substitution).filter(Boolean),
    selection:{basis:chosen.basis,id:chosen.selected.id,comparisons:chosen.comparisons,alternatives:chosen.alternatives,
      configuration:{comparison:options.comparison??{},ablations:options.ablations??{},budget,width:options.beamWidth}},
    search:{visited:passes.reduce((n,r)=>n+r.search.visited,0),pruned:passes.reduce((n,r)=>n+r.search.pruned,0),
      peak:Math.max(...passes.map(r=>r.search.peak)),truncatedAt}};
}
